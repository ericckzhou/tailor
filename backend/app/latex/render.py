"""Render a ``Resume`` back to LaTeX in the Jake's-template layout.

The output is the exact inverse of ``app.latex.importer``: importing a
resume and rendering it reproduces the original source up to comments and
whitespace (see ``app.latex.normalize``). Every text field passes through
``markup_to_tex``, so user text can never inject LaTeX commands.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from app.models.resume import (
    DEFAULT_SECTION_ORDER,
    CUSTOM_PREFIX,
    Bullet,
    CustomEntry,
    CustomSection,
    DateRange,
    Education,
    Experience,
    Header,
    Project,
    Resume,
    SectionKey,
    SkillCategory,
)
from app.profile.markup import markup_to_tex

__all__ = ["PREAMBLE", "PdfMetadata", "document_preamble", "render_header", "render_resume", "RenderError"]

PREAMBLE = (Path(__file__).parent / "templates" / "preamble.tex").read_text(encoding="utf-8")
_BEGIN_DOCUMENT = "\\begin{document}"
_PDF_STRING_ESCAPES = {
    "\\": r"\textbackslash{}",
    "{": r"\{",
    "}": r"\}",
    "%": r"\%",
    "#": r"\#",
    "&": r"\&",
    "_": r"\_",
    "$": r"\$",
    "~": r"\textasciitilde{}",
    "^": r"\textasciicircum{}",
}
_WHITESPACE = re.compile(r"\s+")

_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_URL_ESCAPES = (("%", "\\%"), ("#", "\\#"))


class RenderError(ValueError):
    """The resume contains a value that cannot be rendered safely."""


@dataclass(frozen=True)
class PdfMetadata:
    """Document info written into the PDF (what viewers show as its title)."""

    title: str
    author: str


def _pdf_string(text: str) -> str:
    """Escape for a hyperref PDF-info value; Unicode passes through as-is."""
    return "".join(_PDF_STRING_ESCAPES.get(ch, ch) for ch in _WHITESPACE.sub(" ", text).strip())


# hyperref defaults to pdfstartview=Fit, so viewers open the whole page shrunk to the pane.
_START_VIEW = "pdfstartview={XYZ null null 0.80}"  # open at 80% zoom instead


def _hypersetup(meta: PdfMetadata) -> str:
    title, author = _pdf_string(meta.title), _pdf_string(meta.author)
    return f"\\hypersetup{{pdftitle={{{title}}}, pdfauthor={{{author}}}, {_START_VIEW}}}\n"


def _tex(markup: str) -> str:
    return markup_to_tex(markup)


def _url(url: str) -> str:
    if any(ch.isspace() or ch in "{}\\" for ch in url):
        raise RenderError(f"unsafe link target {url!r}")
    for plain, escaped in _URL_ESCAPES:
        url = url.replace(plain, escaped)
    return url


def _month(value: str) -> str:
    year, month = value.split("-")
    return f"{_MONTHS[int(month) - 1]} {year}"


def _date_range(dates: DateRange) -> str:
    end = "Present" if dates.end == "present" else _month(dates.end)
    return f"{_month(dates.start)} -- {end}"


def _dates(entry: Education | Experience | Project | CustomEntry) -> str:
    """The dates as written when kept that way, else the range, else nothing."""
    if entry.dates_text:
        return _tex(entry.dates_text)
    return _date_range(entry.dates) if entry.dates else ""


def _opt(markup: str | None) -> str:
    return _tex(markup) if markup else ""


def _header(header: Header) -> str:
    parts = [_tex(header.location)] if header.location else []
    if header.phone:
        parts.append(_tex(header.phone))
    email = _url(header.email)
    parts.append(f"\\href{{mailto:{email}}}{{\\underline{{{email}}}}}")
    parts.extend(f"\\href{{{_url(link.url)}}}{{\\underline{{{_tex(link.label)}}}}}" for link in header.links)
    return (
        "%----------HEADING----------\n"
        "\\begin{center}\n"
        f"    \\textbf{{\\Huge \\scshape {_tex(header.name)}}} \\\\ \\vspace{{1pt}}\n"
        f"    \\small {' $|$\n    '.join(parts)}\n"
        "\\end{center}\n"
    )


def _item_list(texts: list[str]) -> list[str]:
    if not texts:
        return []
    items = [f"      \\resumeItem{{{_tex(t)}}}" for t in texts]
    return ["    \\resumeItemListStart", *items, "    \\resumeItemListEnd"]


def _items(bullets: tuple[Bullet, ...]) -> list[str]:
    return _item_list([b.variants[0].text for b in bullets if not b.retired])


def _education(entry: Education) -> list[str]:
    return [
        "  \\resumeSubheading",
        f"    {{{_tex(entry.school)}}}{{{_opt(entry.location)}}}",
        f"    {{{_tex(entry.degree)}}}{{{_dates(entry)}}}",
        *(_item_list(list(entry.details)) or ["    \\par\\vspace{5pt}"]),
    ]


def _experience(entry: Experience) -> list[str]:
    return [
        "  \\resumeSubheading",
        f"    {{{_tex(entry.title)}}}{{{_dates(entry)}}}",
        f"    {{{_tex(entry.company)}}}{{{_opt(entry.location)}}}",
        *_items(entry.bullets),
    ]


def _project(entry: Project) -> list[str]:
    name = _tex(entry.name)
    if entry.url:
        name = f"\\underline{{\\href{{{_url(entry.url)}}}{{{name}}}}}"
    heading = f"\\textbf{{{name}}}"
    if entry.tech:
        heading += f" $|$ \\emph{{{', '.join(_tex(t) for t in entry.tech)}}}"
    return [
        "  \\resumeProjectHeading",
        f"    {{{heading}}}{{{_dates(entry)}}}",
        *_items(entry.bullets),
    ]


def _custom_entry(entry: CustomEntry) -> list[str]:
    """Jake's layout: a two-line heading when there is a second line, else a one-line one."""
    if entry.heading is None:
        heading = ["  \\item"]  # lines only: an unlabelled item holding the list
    elif entry.subheading or entry.location:
        heading = [
            "  \\resumeSubheading",
            f"    {{{_tex(entry.heading)}}}{{{_dates(entry)}}}",
            f"    {{{_opt(entry.subheading)}}}{{{_opt(entry.location)}}}",
        ]
    else:
        heading = ["  \\resumeProjectHeading", f"    {{\\textbf{{{_tex(entry.heading)}}}}}{{{_dates(entry)}}}"]
    return [*heading, *_item_list(list(entry.lines))]


def _subheading_list(lines: list[str]) -> list[str]:
    return ["\\resumeSubHeadingListStart", *lines, "\\resumeSubHeadingListEnd"]


def _skills(categories: tuple[SkillCategory, ...]) -> list[str]:
    rows = [f"    \\textbf{{{_tex(c.label)}}}{{: {', '.join(_tex(i) for i in c.items)}}}" for c in categories]
    return [
        "\\begin{itemize}[leftmargin=0.15in, label={}]",
        "  \\small{\\item{",
        " \\\\\n".join(rows),
        "  }}",
        "\\end{itemize}",
    ]


def _section_body(resume: Resume, key: SectionKey | CustomSection) -> list[str]:
    if isinstance(key, CustomSection):
        return _subheading_list([line for e in key.entries for line in _custom_entry(e)])
    if key == "education":
        return _subheading_list([line for e in resume.education for line in _education(e)])
    if key == "experience":
        return _subheading_list([line for e in resume.experience for line in _experience(e)])
    if key == "projects":
        return _subheading_list([line for e in resume.projects for line in _project(e)])
    return _skills(resume.skills)


def section_order(resume: Resume) -> tuple[str, ...]:
    """The stored order, plus any built-in section missing from it (they render last)."""
    missing = tuple(k for k in DEFAULT_SECTION_ORDER if k not in resume.section_order)
    return (*resume.section_order, *missing)


def _sections(resume: Resume) -> list[tuple[str, SectionKey | CustomSection]]:
    """(title, section) for every non-empty section, in order."""
    custom = {s.id: s for s in resume.custom}
    out: list[tuple[str, SectionKey | CustomSection]] = []
    for ref in section_order(resume):
        if ref.startswith(CUSTOM_PREFIX):
            section = custom[ref.removeprefix(CUSTOM_PREFIX)]
            if section.entries:
                out.append((section.title, section))
        elif getattr(resume, ref):
            out.append((getattr(resume.sections, ref), ref))
    return out


def _preamble(meta: PdfMetadata | None) -> str:
    if meta is None:
        return PREAMBLE
    return PREAMBLE.replace(_BEGIN_DOCUMENT, _hypersetup(meta) + _BEGIN_DOCUMENT, 1)


def render_resume(resume: Resume, *, pdf_meta: PdfMetadata | None = None) -> str:
    """Full LaTeX document. Retired bullets and empty sections are omitted.

    Without ``pdf_meta`` the output is byte-for-byte what reproduction
    verification compares against the imported source.
    """
    chunks = [_preamble(pdf_meta), "\n", _header(resume.header)]
    for title, key in _sections(resume):
        chunks.append(f"\n%-----------{title.upper()}-----------\n")
        chunks.append(f"\\section{{{_tex(title)}}}\n")
        chunks.append("\n".join(_section_body(resume, key)) + "\n")
    chunks.append("\n\\end{document}\n")
    return "".join(chunks)


def document_preamble(meta: PdfMetadata) -> str:
    """The resume's preamble with PDF title/author, ending at ``\begin{document}``; for documents styled like it."""
    return _preamble(meta)


def render_header(header: Header) -> str:
    """The resume's centred name and contact line."""
    return _header(header)
