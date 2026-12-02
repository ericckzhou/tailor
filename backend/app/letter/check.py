"""Fact-check a cover letter against the profile, one paragraph at a time.

A paragraph may state only what the experience it cites backs up, as a bullet
wording may (see ``app.tailor.factcheck``):

* numbers: those recorded for the cited bullets, plus years and any number in
  the company's name or the role;
* technologies: those the cited bullets claim or the cited projects list, plus
  anything in the skills section (the candidate lists those as known), and the
  terms the user confirmed for a cited bullet on this resume;
* ownership: no stronger than the strongest cited bullet. Unlike a bullet, a
  letter says "I led ...", so every word is looked at, not just the first.

Citations of ids not in the profile are reported, and fail the paragraph.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from app.latex.claims import SCOPE_VERBS, extract_metrics
from app.letter.model import CoverLetter, LetterParagraph
from app.lexicon import Lexicon
from app.models.resume import Bullet, MetricClaim, Resume, ScopeLevel, TechClaim
from app.tailor.factcheck import SCOPE_RANK, Violation, check_claims, claimed_scope

__all__ = ["ParagraphCheck", "check_letter", "letter_ok", "letter_problems"]

_YEAR = re.compile(r"^(19[5-9]\d|20\d\d)$")
_WORD = re.compile(r"[a-z]+")
_SUBJECT = "the experience this paragraph cites"


@dataclass(frozen=True)
class ParagraphCheck:
    ok: bool
    violations: tuple[Violation, ...] = ()
    unknown_evidence: tuple[str, ...] = ()


@dataclass(frozen=True)
class _Sources:
    """What each citable id brings: its bullets, and (for a project) its tech list."""

    bullets: dict[str, tuple[Bullet, ...]]
    tech: dict[str, frozenset[str]]
    listed: frozenset[str]  # every technology in the skills section


def _sources(resume: Resume, lexicon: Lexicon, skills: Mapping[str, Sequence[str]]) -> _Sources:
    live = lambda bullets: tuple(b for b in bullets if not b.retired)  # noqa: E731
    bullets: dict[str, tuple[Bullet, ...]] = {}
    tech: dict[str, frozenset[str]] = {}
    for job in resume.experience:
        for b in live(job.bullets):
            bullets[b.id] = (b,)
    for project in resume.projects:
        for b in live(project.bullets):
            bullets[b.id] = (b,)
        bullets[project.id] = live(project.bullets)
        tech[project.id] = frozenset(t for item in project.tech for t in lexicon.find(item))
    for school in resume.education:
        bullets[school.id] = ()
    items = [i for c in resume.skills for i in c.items] + [i for edited in skills.values() for i in edited]
    listed = frozenset(t for item in items for t in lexicon.find(item))
    return _Sources(bullets, tech, listed)


def _stated_scope(plain: str) -> ScopeLevel:
    words = set(_WORD.findall(plain.lower()))
    stated: ScopeLevel = "built"
    for level, verbs in SCOPE_VERBS.items():
        if words & verbs and SCOPE_RANK[level] > SCOPE_RANK[stated]:
            stated = level
    return stated


def _check(
    paragraph: LetterParagraph,
    sources: _Sources,
    lexicon: Lexicon,
    terms: Mapping[str, Sequence[str]],
    job_numbers: frozenset[str],
) -> ParagraphCheck:
    known = [i for i in dict.fromkeys(paragraph.evidence) if i in sources.bullets]
    unknown = tuple(i for i in dict.fromkeys(paragraph.evidence) if i not in sources.bullets)
    cited = [b for i in known for b in sources.bullets[i]]
    metrics = {c.value for b in cited for c in b.claims if isinstance(c, MetricClaim)}
    metrics |= {m for m in extract_metrics(paragraph.text) if _YEAR.match(m) or m in job_numbers}
    tech = set(sources.listed)
    tech |= {v for b in cited for c in b.claims if isinstance(c, TechClaim) for v in c.values}
    for i in known:
        tech |= sources.tech.get(i, frozenset())
    for b in cited:
        for term in terms.get(b.id, ()):
            tech |= {term, *lexicon.parts(term)}
    scope = max((claimed_scope(b) for b in cited), key=SCOPE_RANK.__getitem__, default="built")
    violations = check_claims(
        paragraph.text, lexicon, metrics=metrics, tech=tech, scope=scope,
        stated=_stated_scope(paragraph.text), subject=_SUBJECT,
    )  # fmt: skip
    return ParagraphCheck(ok=not violations and not unknown, violations=violations, unknown_evidence=unknown)


def check_letter(
    letter: CoverLetter,
    resume: Resume,
    lexicon: Lexicon,
    *,
    terms: Mapping[str, Sequence[str]] | None = None,
    skills: Mapping[str, Sequence[str]] | None = None,
    company: str = "",
    role: str = "",
) -> tuple[ParagraphCheck, ...]:
    """One check per paragraph, in order.

    ``terms`` (bullet id -> confirmed terms) and ``skills`` (category id -> items) are this
    resume's own edits; they widen what the letter may name, as they do on the resume.
    """
    sources = _sources(resume, lexicon, skills or {})
    job_numbers = frozenset(extract_metrics(f"{company} {role}"))
    return tuple(_check(p, sources, lexicon, terms or {}, job_numbers) for p in letter.paragraphs)


def letter_ok(checks: Sequence[ParagraphCheck]) -> bool:
    return all(c.ok for c in checks)


def letter_problems(checks: Sequence[ParagraphCheck]) -> list[str]:
    """Each problem as "paragraph N: what's wrong", for an error message."""
    problems: list[str] = []
    for n, check in enumerate(checks, start=1):
        problems += [f"paragraph {n} {v.message}" for v in check.violations]
        problems += [f"paragraph {n} cites {i}, which is not in your profile" for i in check.unknown_evidence]
    return problems
