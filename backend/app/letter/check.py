"""Fact-check a cover letter against the profile, one paragraph at a time.

A paragraph may state only what the experience it cites backs up, as a bullet
wording may (see ``app.tailor.factcheck``):

* numbers: those recorded for the cited bullets, plus years and any number in
  the company's name or the role. A number recorded for another bullet of a
  job or project the paragraph cites counts too (small models cite the right
  job but the wrong bullet of it); a number from an uncited entry does not;
* technologies: any the profile shows: claimed by any live bullet, listed by
  any project, or in the skills section (the candidate knows all of these, so a
  closing paragraph may name them without citing), plus the terms the user
  confirmed for a cited bullet on this resume;
* ownership: no stronger than the strongest cited bullet. Unlike a bullet, a
  letter says "I led ...", so every word is looked at, not just the first.

Citations of ids not in the profile are reported, and fail the paragraph.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from app.latex.claims import SCOPE_VERBS, extract_metrics
from app.letter.model import CoverLetter
from app.lexicon import Lexicon
from app.models.resume import Bullet, MetricClaim, Resume, ScopeLevel, TechClaim
from app.profile.markup import markup_to_plain
from app.tailor.factcheck import SCOPE_RANK, Violation, backed_numbers, check_claims, claimed_scope

__all__ = ["ParagraphCheck", "check_letter", "check_passage", "letter_ok", "letter_problems"]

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
    entry: dict[str, str]  # bullet id -> id of the job or project it belongs to
    siblings: dict[str, tuple[Bullet, ...]]  # job or project id -> its live bullets
    listed: frozenset[str]  # every technology the profile shows: skills, bullet claims, project tech


def _sources(resume: Resume, lexicon: Lexicon, skills: Mapping[str, Sequence[str]]) -> _Sources:
    live = lambda bullets: tuple(b for b in bullets if not b.retired)  # noqa: E731
    bullets: dict[str, tuple[Bullet, ...]] = {}
    tech: dict[str, frozenset[str]] = {}
    entry: dict[str, str] = {}
    siblings: dict[str, tuple[Bullet, ...]] = {}
    for owner in [*resume.experience, *resume.projects]:
        siblings[owner.id] = live(owner.bullets)
        for b in siblings[owner.id]:
            bullets[b.id] = (b,)
            entry[b.id] = owner.id
    for project in resume.projects:
        bullets[project.id] = siblings[project.id]
        tech[project.id] = frozenset(t for item in project.tech for t in lexicon.find(item))
    for school in resume.education:
        bullets[school.id] = ()
    items = [i for c in resume.skills for i in c.items] + [i for edited in skills.values() for i in edited]
    claimed = {v for owned in siblings.values() for b in owned for c in b.claims if isinstance(c, TechClaim) for v in c.values}
    listed = frozenset(t for item in items for t in lexicon.find(item)) | frozenset(claimed).union(*tech.values())
    return _Sources(bullets, tech, entry, siblings, listed)


def _stated_scope(plain: str) -> ScopeLevel:
    words = set(_WORD.findall(plain.lower()))
    stated: ScopeLevel = "built"
    for level, verbs in SCOPE_VERBS.items():
        if words & verbs and SCOPE_RANK[level] > SCOPE_RANK[stated]:
            stated = level
    return stated


def _metrics(bullet: Bullet) -> set[str]:
    """Its recorded numbers, plus those its own wording states (number words in older profiles)."""
    own = extract_metrics(markup_to_plain(bullet.variants[0].text))
    return {c.value for c in bullet.claims if isinstance(c, MetricClaim)} | set(own)


def _bullets_holding_stated_numbers(text: str, cited: Sequence[Bullet], sources: _Sources) -> list[Bullet]:
    """Uncited bullets of the cited jobs and projects that record a number the text states
    but no cited bullet does: the text is about that entry, so it backs the number."""
    backed = backed_numbers({m for b in cited for m in _metrics(b)})
    unbacked = set(extract_metrics(text)) - backed
    if not unbacked:
        return []
    seen = {b.id for b in cited}
    owners = dict.fromkeys(sources.entry[b.id] for b in cited)
    return [
        b
        for owner in owners
        for b in sources.siblings[owner]
        if b.id not in seen and backed_numbers(_metrics(b)) & unbacked
    ]


def _check(
    text: str,
    evidence: Sequence[str],
    sources: _Sources,
    lexicon: Lexicon,
    terms: Mapping[str, Sequence[str]],
    job_numbers: frozenset[str],
    subject: str = _SUBJECT,
) -> ParagraphCheck:
    known = [i for i in dict.fromkeys(evidence) if i in sources.bullets]
    unknown = tuple(i for i in dict.fromkeys(evidence) if i not in sources.bullets)
    cited = [b for i in known for b in sources.bullets[i]]
    # These back only their numbers: not their technologies, nor a stronger ownership verb.
    holding = _bullets_holding_stated_numbers(text, cited, sources)
    metrics = {m for b in [*cited, *holding] for m in _metrics(b)}
    metrics |= {m for m in extract_metrics(text) if _YEAR.match(m) or m in job_numbers}
    tech = set(sources.listed)
    tech |= {v for b in cited for c in b.claims if isinstance(c, TechClaim) for v in c.values}
    for i in {*known, *(sources.entry[b.id] for b in cited)}:
        tech |= sources.tech.get(i, frozenset())
    for b in cited:
        for term in terms.get(b.id, ()):
            tech |= {term, *lexicon.parts(term)}
    scope = max((claimed_scope(b) for b in cited), key=SCOPE_RANK.__getitem__, default="built")
    violations = check_claims(
        text, lexicon, metrics=metrics, tech=tech, scope=scope, stated=_stated_scope(text), subject=subject,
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
    return tuple(_check(p.text, p.evidence, sources, lexicon, terms or {}, job_numbers) for p in letter.paragraphs)


def check_passage(
    text: str,
    evidence: Sequence[str],
    resume: Resume,
    lexicon: Lexicon,
    *,
    terms: Mapping[str, Sequence[str]] | None = None,
    skills: Mapping[str, Sequence[str]] | None = None,
    company: str = "",
    role: str = "",
    subject: str = _SUBJECT,
) -> ParagraphCheck:
    """Check any passage written about the candidate (a letter paragraph, a screening answer) by the same rules.

    ``subject`` names what backs it in the messages, e.g. "the experience this answer cites"."""
    sources = _sources(resume, lexicon, skills or {})
    job_numbers = frozenset(extract_metrics(f"{company} {role}"))
    return _check(text, evidence, sources, lexicon, terms or {}, job_numbers, subject)


def letter_ok(checks: Sequence[ParagraphCheck]) -> bool:
    return all(c.ok for c in checks)


def letter_problems(checks: Sequence[ParagraphCheck]) -> list[str]:
    """Each problem as "paragraph N: what's wrong", for an error message."""
    problems: list[str] = []
    for n, check in enumerate(checks, start=1):
        problems += [f"paragraph {n} {v.message}" for v in check.violations]
        problems += [f"paragraph {n} cites {i}, which is not in your profile" for i in check.unknown_evidence]
    return problems
