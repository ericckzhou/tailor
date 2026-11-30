"""Keep a tailored resume to one page by dropping the least relevant content.

Tailoring already ranks bullets and projects by relevance, so fitting is just
tightening its limits until the compiled PDF fits, in a fixed order:

1. fewer bullets per entry, down to ``KEEP_BULLETS``;
2. fewer projects, down to one;
3. finally ``MIN_BULLETS`` bullets per entry.

Limits the user already set are never loosened. Deterministic: the same
profile, posting and options always give the same result.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass

from app.export.archive import export_document
from app.export.pages import page_count
from app.lexicon import Lexicon
from app.models.resume import Resume
from app.tailor.plan import TailorOptions, TailorResult, tailor

__all__ = ["KEEP_BULLETS", "MIN_BULLETS", "FitResult", "page_count", "tailor_to_fit"]

KEEP_BULLETS = 3
MIN_BULLETS = 2

Compiler = Callable[[str], bytes]


@dataclass(frozen=True)
class FitResult:
    result: TailorResult
    tex: str
    pdf: bytes
    pages: int
    fits: bool
    options: TailorOptions  # the limits actually used
    attempts: int


def _candidates(resume: Resume, options: TailorOptions) -> Iterator[TailorOptions]:
    yield options
    most_bullets = max((len([b for b in e.bullets if not b.retired]) for e in (*resume.experience, *resume.projects)), default=0)
    bullets = min(options.max_bullets_per_entry or most_bullets, most_bullets)
    projects = min(options.max_projects if options.max_projects is not None else len(resume.projects), len(resume.projects))

    seen = {(options.max_bullets_per_entry, options.max_projects)}

    def make(b: int, p: int) -> TailorOptions | None:
        key = (b, p)
        if key in seen:
            return None
        seen.add(key)
        return options.model_copy(update={"max_bullets_per_entry": b, "max_projects": p})

    steps: list[tuple[int, int]] = [(b, projects) for b in range(bullets - 1, KEEP_BULLETS - 1, -1)]
    b_keep = min(bullets, KEEP_BULLETS)
    steps += [(b_keep, p) for p in range(projects - 1, 0, -1)]
    steps += [(b, min(projects, 1)) for b in range(b_keep - 1, MIN_BULLETS - 1, -1)]
    for b, p in steps:
        if b < 1:
            continue
        candidate = make(b, p)
        if candidate is not None:
            yield candidate


def tailor_to_fit(
    resume: Resume,
    posting: str,
    lexicon: Lexicon,
    options: TailorOptions,
    compiler: Compiler,
    *,
    max_pages: int = 1,
    rewordings: Mapping[str, str] | None = None,
) -> FitResult:
    """Tailor, then tighten limits until the PDF has at most ``max_pages`` pages.

    If nothing fits, the shortest attempt is returned with ``fits=False``.
    """
    best: FitResult | None = None
    attempts = 0
    for candidate in _candidates(resume, options):
        attempts += 1
        result = tailor(resume, posting, lexicon, candidate, rewordings=rewordings)
        tex = export_document(result.resume).tex
        pdf = compiler(tex)
        pages = page_count(pdf)
        current = FitResult(result, tex, pdf, pages, pages <= max_pages, candidate, attempts)
        if current.fits:
            return current
        if best is None or pages < best.pages:
            best = current
    assert best is not None  # the first candidate always runs
    return FitResult(best.result, best.tex, best.pdf, best.pages, False, best.options, attempts)
