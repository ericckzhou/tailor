"""Tailor a resume to a posting by selection and ordering only.

What changes:
* each bullet shows its best-matching approved wording that passes fact-check,
  or the saved wording the user chose for this resume;
* bullets within an entry, and projects, are ordered by relevance (ties keep
  the original order); optional limits drop the least relevant bullets,
  projects and experience entries (kept experience stays in date order);
* skills that the posting asks for move to the front of their category,
  unless the user edited that category's skills for this resume.

What never changes: the order of experience and education, any text, any claim.
Every wording on the page is either user/import-approved and fact-checked,
or listed in the report as unverified.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from pydantic import BaseModel, ConfigDict, Field

from app.lexicon import Lexicon
from app.models.resume import Bullet, Experience, Project, Resume, SkillCategory, Variant
from app.profile.markup import markup_to_plain
from app.tailor.factcheck import Violation, check_wording
from app.tailor.posting import Posting, analyze_posting

__all__ = [
    "OPTIONAL_SHARE",
    "REWORDING_ID",
    "RejectedVariant",
    "TailorOptions",
    "TailorReport",
    "TailorResult",
    "TermMatch",
    "coverage",
    "tailor",
]


REWORDING_ID = "ai"  # variant id given to a one-off rewording on the tailored page
# The most that "nice to have" terms, all together, count for in the match score
# when the posting also has required terms, however many optional terms it lists.
OPTIONAL_SHARE = 0.25


class TailorOptions(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    max_bullets_per_entry: int | None = Field(default=None, ge=1, le=20)
    max_projects: int | None = Field(default=None, ge=0, le=20)
    max_experience: int | None = Field(default=None, ge=1, le=20)


@dataclass(frozen=True)
class TermMatch:
    term: str
    weight: float
    required: bool
    evidence: tuple[str, ...]  # ids of bullets, projects or skill categories on the page


@dataclass(frozen=True)
class RejectedVariant:
    bullet_id: str
    variant_id: str
    violations: tuple[Violation, ...]


@dataclass(frozen=True)
class TailorReport:
    matched: tuple[TermMatch, ...]
    missing: tuple[TermMatch, ...]
    coverage: float  # share of posting weight evidenced on the page
    dropped_entries: tuple[str, ...]
    dropped_bullets: tuple[str, ...]
    rejected_variants: tuple[RejectedVariant, ...]
    unverified_bullets: tuple[str, ...]  # no approved, fact-checked wording; first wording used as-is
    reworded_bullets: tuple[str, ...] = ()  # on the page with a one-off rewording (e.g. Claude's)
    edited_skills: tuple[str, ...] = ()  # skill categories the user edited for this resume


@dataclass(frozen=True)
class TailorResult:
    resume: Resume
    posting: Posting
    report: TailorReport


@dataclass(frozen=True)
class _Scored:
    bullet: Bullet
    score: float


class _Tailor:
    def __init__(
        self,
        posting: Posting,
        lexicon: Lexicon,
        options: TailorOptions,
        rewordings: Mapping[str, str],
        skill_edits: Mapping[str, Sequence[str]],
        wordings: Mapping[str, str],
        terms: Mapping[str, Sequence[str]],
    ) -> None:
        self.posting = posting
        # Only terms the posting asks for may be confirmed for a bullet.
        wanted = {t.term for t in posting.terms}
        self.terms = {
            bullet_id: frozenset(c for t in found if (c := lexicon.canonical(t)) in wanted)
            for bullet_id, found in terms.items()
        }
        self.lexicon = lexicon
        self.options = options
        self.rewordings = rewordings
        self.wordings = wordings
        self.skill_edits = skill_edits
        self.edited_skills: list[str] = []
        self.reworded: list[str] = []
        self.rejected: list[RejectedVariant] = []
        self.unverified: list[str] = []
        self.dropped_bullets: list[str] = []
        self.dropped_entries: list[str] = []

    def text_score(self, text: str) -> float:
        return sum(self.posting.weight(t) for t in self.lexicon.find(markup_to_plain(text)))

    def reworded_variant(self, bullet: Bullet) -> _Scored | None:
        """The one-off rewording for ``bullet``, if it has one that passes fact-check."""
        text = self.rewordings.get(bullet.id)
        if text is None:
            return None
        violations = check_wording(bullet, text, self.lexicon, extra_tech=self.terms.get(bullet.id, frozenset()))
        if violations:
            self.rejected.append(RejectedVariant(bullet.id, REWORDING_ID, violations))
            return None
        self.reworded.append(bullet.id)
        taken = {v.id for v in bullet.variants}
        variant_id = next(i for i in (REWORDING_ID, *(f"{REWORDING_ID}-{n}" for n in range(2, 100))) if i not in taken)
        variant = Variant(id=variant_id, text=text)
        return _Scored(bullet.model_copy(update={"variants": (variant, *bullet.variants)}), self.text_score(text))

    def choose_variant(self, bullet: Bullet) -> _Scored:
        if (reworded := self.reworded_variant(bullet)) is not None:
            return reworded
        chosen_id = self.wordings.get(bullet.id)
        best: tuple[bool, bool, float, int, Variant] | None = None
        for index, variant in enumerate(bullet.variants):
            if not variant.is_approved:
                continue
            violations = check_wording(bullet, variant.text, self.lexicon)
            if violations:
                self.rejected.append(RejectedVariant(bullet.id, variant.id, violations))
                continue
            # The user's choice for this resume wins, then their default wording for the bullet;
            # otherwise the best match, ties to the earlier wording.
            picked, preferred = variant.id == chosen_id, variant.id == bullet.preferred
            candidate = (picked, preferred, self.text_score(variant.text), -index, variant)
            if best is None or candidate[:4] > best[:4]:
                best = candidate
        if best is None:
            self.unverified.append(bullet.id)
            return _Scored(bullet, self.text_score(bullet.variants[0].text))
        _, _, score, _, chosen = best
        others = tuple(v for v in bullet.variants if v.id != chosen.id)
        return _Scored(bullet.model_copy(update={"variants": (chosen, *others)}), score)

    def bullets(self, bullets: tuple[Bullet, ...]) -> tuple[tuple[Bullet, ...], float]:
        scored = [self.choose_variant(b) for b in bullets if not b.retired]
        ranked = [s for _, s in sorted(enumerate(scored), key=lambda p: (-p[1].score, p[0]))]
        limit = self.options.max_bullets_per_entry
        kept, dropped = (ranked[:limit], ranked[limit:]) if limit is not None else (ranked, [])
        self.dropped_bullets += [s.bullet.id for s in dropped]
        return tuple(s.bullet for s in kept), sum(s.score for s in kept)

    def experience(self, entries: tuple[Experience, ...]) -> tuple[Experience, ...]:
        """Tailor each entry; over the limit, drop the least relevant but keep date order."""
        scored: list[tuple[float, int, Experience]] = []
        for index, entry in enumerate(entries):
            bullets, score = self.bullets(entry.bullets)
            scored.append((score, index, entry.model_copy(update={"bullets": bullets})))
        limit = self.options.max_experience
        if limit is None or limit >= len(scored):
            return tuple(e for _, _, e in scored)
        ranked = sorted(scored, key=lambda s: (-s[0], s[1]))
        self.dropped_entries += [e.id for _, _, e in ranked[limit:]]
        return tuple(e for _, _, e in sorted(ranked[:limit], key=lambda s: s[1]))

    def projects(self, projects: tuple[Project, ...]) -> tuple[Project, ...]:
        scored: list[tuple[float, int, Project]] = []
        for index, project in enumerate(projects):
            bullets, score = self.bullets(project.bullets)
            score += sum(self.text_score(t) for t in project.tech)
            scored.append((score, index, project.model_copy(update={"bullets": bullets})))
        ranked = [p for _, _, p in sorted(scored, key=lambda s: (-s[0], s[1]))]
        limit = self.options.max_projects
        if limit is not None:
            self.dropped_entries += [p.id for p in ranked[limit:]]
            ranked = ranked[:limit]
        return tuple(ranked)

    def skills(self, categories: tuple[SkillCategory, ...]) -> tuple[SkillCategory, ...]:
        """Matched skills first; a category the user edited for this job keeps their items and order."""
        kept: list[SkillCategory] = []
        for category in categories:
            if category.id in self.skill_edits:
                self.edited_skills.append(category.id)
                items = tuple(self.skill_edits[category.id])
            else:
                order = sorted(enumerate(category.items), key=lambda p: (-self.text_score(p[1]), p[0]))
                items = tuple(item for _, item in order)
            if items:  # an edit that removes every item leaves the category out
                kept.append(category.model_copy(update={"items": items}))
        return tuple(kept)


def _evidence(resume: Resume, lexicon: Lexicon) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {}

    def add(source_id: str, text: str) -> None:
        for term in lexicon.find(markup_to_plain(text)):
            found.setdefault(term, [])
            if source_id not in found[term]:
                found[term].append(source_id)

    for entry in (*resume.experience, *resume.projects):
        for bullet in entry.bullets:
            add(bullet.id, bullet.variants[0].text)
    for project in resume.projects:
        add(project.id, ", ".join(project.tech))
    for category in resume.skills:
        add(category.id, ", ".join(category.items))
    return found


def _shown_share(matches: Sequence[TermMatch]) -> float | None:
    """Weighted share of ``matches`` evidenced on the page, or None if there are none."""
    total = sum(m.weight for m in matches)
    if not total:
        return None
    return sum(m.weight for m in matches if m.evidence) / total


def coverage(matches: Sequence[TermMatch]) -> float:
    """Match score: how much of what the posting asks for is shown on the page.

    Required and optional terms are scored as separate pools. When the posting has
    both, optional terms together count for ``OPTIONAL_SHARE`` of the score, so a
    long nice-to-have list can't outweigh the requirements. When it has only one
    kind, that kind fills the whole scale.
    """
    required = _shown_share([m for m in matches if m.required])
    optional = _shown_share([m for m in matches if not m.required])
    if required is None and optional is None:
        return 0.0
    if optional is None:
        score = required
    elif required is None:
        score = optional
    else:
        score = (1 - OPTIONAL_SHARE) * required + OPTIONAL_SHARE * optional
    return round(score, 4)


def _report(resume: Resume, posting: Posting, lexicon: Lexicon, state: _Tailor) -> TailorReport:
    evidence = _evidence(resume, lexicon)
    matches = [
        TermMatch(t.term, t.weight, t.required, tuple(evidence.get(t.term, ()))) for t in posting.terms
    ]
    return TailorReport(
        matched=tuple(m for m in matches if m.evidence),
        missing=tuple(m for m in matches if not m.evidence),
        coverage=coverage(matches),
        dropped_entries=tuple(state.dropped_entries),
        dropped_bullets=tuple(state.dropped_bullets),
        rejected_variants=tuple(state.rejected),
        unverified_bullets=tuple(state.unverified),
        reworded_bullets=tuple(b.id for b in resume.all_bullets() if b.id in state.reworded),
        edited_skills=tuple(state.edited_skills),
    )


def tailor(
    resume: Resume,
    posting_text: str,
    lexicon: Lexicon,
    options: TailorOptions | None = None,
    *,
    rewordings: Mapping[str, str] | None = None,
    skills: Mapping[str, Sequence[str]] | None = None,
    wordings: Mapping[str, str] | None = None,
    terms: Mapping[str, Sequence[str]] | None = None,
) -> TailorResult:
    """Tailor ``resume`` to a posting. ``rewordings`` (bullet id -> wording) are
    used in place of the approved wordings when they pass fact-check.
    ``skills`` (category id -> items) are the user's own skill lists for this
    resume, used as given; unknown categories are ignored. ``wordings``
    (bullet id -> variant id) pick which saved wording a bullet uses, when that
    wording is approved and passes fact-check; a rewording still comes first.
    ``terms`` (bullet id -> terms) are posting terms the user confirmed their
    experience covers: that bullet's rewording may name them; others are ignored."""
    posting = analyze_posting(posting_text, lexicon)
    state = _Tailor(posting, lexicon, options or TailorOptions(), rewordings or {}, skills or {}, wordings or {}, terms or {})
    tailored = resume.model_copy(
        update={
            "experience": state.experience(resume.experience),
            "projects": state.projects(resume.projects),
            "skills": state.skills(resume.skills),
        }
    )
    # Re-validate: the tailored resume must satisfy every schema invariant.
    tailored = Resume.model_validate(tailored.model_dump())
    return TailorResult(resume=tailored, posting=posting, report=_report(tailored, posting, lexicon, state))
