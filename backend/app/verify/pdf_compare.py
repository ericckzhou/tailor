"""Compare two PDFs by what a reader (human or ATS) would actually get.

Checks page count and sizes, extracted text, hyperlinks, embedded fonts, and
a pixel-level rendering of every page.
"""

from __future__ import annotations

import difflib
import io
import threading
from dataclasses import asdict, dataclass

import pypdfium2 as pdfium
from PIL import ImageChops
from pypdf import PdfReader

__all__ = ["PdfFacts", "VisualDiff", "PdfComparison", "pdf_facts", "compare_pdfs"]

RENDER_SCALE = 2.0  # 144 dpi: enough to catch a changed digit or a shifted line
_PDFIUM_LOCK = threading.Lock()  # pdfium is not thread-safe

Rect = tuple[float, float, float, float]


@dataclass(frozen=True)
class PdfFacts:
    page_count: int
    page_sizes: tuple[tuple[float, float], ...]
    text: tuple[str, ...]
    links: tuple[tuple[str, Rect], ...]
    fonts: tuple[str, ...]


@dataclass(frozen=True)
class VisualDiff:
    max_diff_ratio: float
    page_ratios: tuple[float, ...]

    @property
    def ok(self) -> bool:
        return self.max_diff_ratio == 0.0


@dataclass(frozen=True)
class PdfComparison:
    page_count_equal: bool
    page_sizes_equal: bool
    text_equal: bool
    links_equal: bool
    fonts_equal: bool
    visual: VisualDiff
    text_diff: str
    link_diff: str
    font_diff: str

    @property
    def ok(self) -> bool:
        return all(
            (
                self.page_count_equal,
                self.page_sizes_equal,
                self.text_equal,
                self.links_equal,
                self.fonts_equal,
                self.visual.ok,
            )
        )

    def to_dict(self) -> dict:
        data = asdict(self)
        data["ok"] = self.ok
        data["visual"]["ok"] = self.visual.ok
        return data


def _round(values) -> Rect:
    return tuple(round(float(v), 2) for v in values)  # type: ignore[return-value]


def _page_links(page) -> list[tuple[str, Rect]]:
    links: list[tuple[str, Rect]] = []
    for ref in page.get("/Annots") or ():
        annot = ref.get_object()
        if annot.get("/Subtype") != "/Link":
            continue
        action = annot.get("/A")
        action = action.get_object() if action is not None else None
        uri = action.get("/URI") if action is not None else None
        if uri is not None:
            links.append((str(uri), _round(annot.get("/Rect", (0, 0, 0, 0)))))
    return links


def _page_fonts(resources, seen: set[int] | None = None) -> set[str]:
    seen = seen if seen is not None else set()
    if resources is None or id(resources) in seen:
        return set()
    seen.add(id(resources))
    resources = resources.get_object()
    names: set[str] = set()
    fonts = resources.get("/Font")
    if fonts is not None:
        for ref in fonts.get_object().values():
            base = ref.get_object().get("/BaseFont")
            if base is not None:
                names.add(str(base))
    xobjects = resources.get("/XObject")
    if xobjects is not None:
        for ref in xobjects.get_object().values():
            xobject = ref.get_object()
            if xobject.get("/Subtype") == "/Form":
                names |= _page_fonts(xobject.get("/Resources"), seen)
    return names


def pdf_facts(pdf: bytes) -> PdfFacts:
    reader = PdfReader(io.BytesIO(pdf))
    pages = reader.pages
    fonts: set[str] = set()
    links: list[tuple[str, Rect]] = []
    for page in pages:
        fonts |= _page_fonts(page.get("/Resources"))
        links.extend(_page_links(page))
    return PdfFacts(
        page_count=len(pages),
        page_sizes=tuple((round(float(p.mediabox.width), 2), round(float(p.mediabox.height), 2)) for p in pages),
        text=tuple(page.extract_text() or "" for page in pages),
        links=tuple(links),
        fonts=tuple(sorted(fonts)),
    )


def _render(pdf: bytes) -> list:
    with _PDFIUM_LOCK:
        document = pdfium.PdfDocument(pdf)
        try:
            return [document[i].render(scale=RENDER_SCALE).to_pil().convert("RGB") for i in range(len(document))]
        finally:
            document.close()


def _visual_diff(a: bytes, b: bytes) -> VisualDiff:
    pages_a, pages_b = _render(a), _render(b)
    ratios: list[float] = []
    for index in range(max(len(pages_a), len(pages_b))):
        if index >= len(pages_a) or index >= len(pages_b) or pages_a[index].size != pages_b[index].size:
            ratios.append(1.0)
            continue
        diff = ImageChops.difference(pages_a[index], pages_b[index]).convert("L")
        histogram = diff.histogram()
        changed = sum(histogram[1:])
        width, height = diff.size
        ratios.append(changed / (width * height))
    return VisualDiff(max_diff_ratio=max(ratios, default=0.0), page_ratios=tuple(ratios))


def _diff(a: list[str], b: list[str]) -> str:
    return "\n".join(difflib.unified_diff(a, b, "expected", "actual", lineterm="", n=1))


def compare_pdfs(expected: bytes, actual: bytes) -> PdfComparison:
    fa, fb = pdf_facts(expected), pdf_facts(actual)
    text_a = "\n".join(fa.text).splitlines()
    text_b = "\n".join(fb.text).splitlines()
    return PdfComparison(
        page_count_equal=fa.page_count == fb.page_count,
        page_sizes_equal=fa.page_sizes == fb.page_sizes,
        text_equal=fa.text == fb.text,
        links_equal=fa.links == fb.links,
        fonts_equal=fa.fonts == fb.fonts,
        visual=_visual_diff(expected, actual),
        text_diff=_diff(text_a, text_b),
        link_diff=_diff([repr(link) for link in fa.links], [repr(link) for link in fb.links]),
        font_diff=_diff(list(fa.fonts), list(fb.fonts)),
    )
