"""Keep a tailored resume to one page by dropping the least relevant content.

Tailoring already ranks bullets and projects by relevance, so fitting is just
tightening its limits until the compiled PDF fits, in a fixed order:

1. fewer bullets per entry, down to ``KEEP_BULLETS``;
2. fewer entries, one at a time from whichever of projects or experience has
   more, down to one of each (so a large experience/project bank still fits);
3. finally ``MIN_BULLETS`` bullets per entry.

Limits the user already set are never loosened. Deterministic: the same
profile, posting and options always give the same result.
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass

from app.export.archive import export_document
from app.export.pages import page_count
from app.latex.compile import Compiler
from app.lexicon import Lexicon
from app.models.resume import Resume
from app.tailor.arrangement import Arrangement
from app.tailor.plan import TailorOptions, TailorResult, tailor

__all__ = ["KEEP_BULLETS", "MIN_BULLETS", "FitResult", "page_count", "tailor_to_fit"]

KEEP_BULLETS = 3
MIN_BULLETS = 2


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
    entries = (*resume.experience, *resume.projects)
    most_bullets = max((len([b for b in e.bullets if not b.retired]) for e in entries), default=0)
    n_projects, n_experience = len(resume.projects), len(resume.experience)
    bullets = min(options.max_bullets_per_entry or most_bullets, most_bullets)
    projects = min(options.max_projects if options.max_projects is not None else n_projects, n_projects)
    experience = min(options.max_experience or n_experience, n_experience)

    def key(b: int | None, p: int | None, e: int | None) -> tuple[int | None, int | None, int | None]:
        return (b, p, None if e is None or e >= n_experience else e)

    seen = {key(options.max_bullets_per_entry, options.max_projects, options.max_experience)}

    def make(b: int, p: int, e: int) -> TailorOptions | None:
        k = key(b, p, e)
        if k in seen:
            return None
        seen.add(k)
        return options.model_copy(update={"max_bullets_per_entry": b, "max_projects": p, "max_experience": k[2]})

    steps: list[tuple[int, int, int]] = [(b, projects, experience) for b in range(bullets - 1, KEEP_BULLETS - 1, -1)]
    b_keep = min(bullets, KEEP_BULLETS)
    # Then drop whole entries, the larger section first so neither is emptied.
    p, e = projects, experience
    while p > 1 or e > 1:
        if p > 1 and (p >= e or e <= 1):
            p -= 1
        else:
            e -= 1
        steps.append((b_keep, p, e))
    steps += [(b, min(projects, 1), min(experience, 1)) for b in range(b_keep - 1, MIN_BULLETS - 1, -1)]
    for b, p, e in steps:
        if b < 1:
            continue
        candidate = make(b, p, e)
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
    skills: Mapping[str, Sequence[str]] | None = None,
    wordings: Mapping[str, str] | None = None,
    terms: Mapping[str, Sequence[str]] | None = None,
    arrangement: Arrangement | None = None,
) -> FitResult:
    """Tailor, then tighten limits until the PDF has at most ``max_pages`` pages.

    If nothing fits, the shortest attempt is returned with ``fits=False``.
    """
    best: FitResult | None = None
    attempts = 0
    for candidate in _candidates(resume, options):
        attempts += 1
        result = tailor(
            resume, posting, lexicon, candidate, rewordings=rewordings, skills=skills, wordings=wordings, terms=terms,
            arrangement=arrangement,
        )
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
