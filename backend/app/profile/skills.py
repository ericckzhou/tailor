"""Edit the profile's skills section: rename, reorder, add or remove categories and skills.

The whole section is replaced in one step. A category sent with an existing id
keeps it, so per-resume skill edits made while tailoring still find it; one
sent without an id is new and gets a fresh ``skill.<slug>`` id.

Every function returns a new ``Resume``; nothing is mutated.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass

from app.models.resume import Resume, SkillCategory
from app.profile.markup import MarkupError, markup_to_plain, markup_to_tex
from app.tailor.skill_edits import MAX_SKILL_ITEMS, normalize_skill

__all__ = ["MAX_CATEGORIES", "MAX_LABEL_CHARS", "SkillsError", "SkillsInput", "set_skills"]

MAX_CATEGORIES = 20
MAX_LABEL_CHARS = 60


class SkillsError(ValueError):
    """A category or skill is missing, malformed, or duplicated."""


@dataclass(frozen=True)
class SkillsInput:
    label: str
    items: tuple[str, ...]
    id: str | None = None


def _label(value: str) -> str:
    clean = " ".join(value.split())
    if not clean:
        raise SkillsError("every skill category needs a name")
    if len(clean) > MAX_LABEL_CHARS:
        raise SkillsError(f"category name {clean[:20]!r}… is longer than {MAX_LABEL_CHARS} characters")
    try:
        markup_to_tex(clean)
    except MarkupError as exc:
        raise SkillsError(f"category name {clean!r} has unsupported formatting: {exc}") from exc
    return clean


def _items(label: str, values: Sequence[str]) -> tuple[str, ...]:
    items: list[str] = []
    for value in values:
        if not value.strip():
            continue
        try:
            items.append(normalize_skill(value))
        except ValueError as exc:
            raise SkillsError(f"{label}: {exc}") from exc
    if not items:
        raise SkillsError(f"{label} has no skills; add some or remove the category")
    if len(items) > MAX_SKILL_ITEMS:
        raise SkillsError(f"{label} has more than {MAX_SKILL_ITEMS} skills")
    lowered = [i.casefold() for i in items]
    duplicate = next((i for i, low in zip(items, lowered) if lowered.count(low) > 1), None)
    if duplicate:
        raise SkillsError(f"{label} lists {duplicate!r} twice")
    return tuple(items)


def _slug(text: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", markup_to_plain(text)).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-") or "skills"


def _other_ids(resume: Resume) -> set[str]:
    used = {e.id for e in (*resume.education, *resume.experience, *resume.projects)}
    for bullet in resume.all_bullets():
        used.add(bullet.id)
        used.update(c.id for c in bullet.claims)
    return used


def _fresh_id(label: str, used: set[str]) -> str:
    base = f"skill.{_slug(label)}"
    candidate, n = base, 2
    while candidate in used:
        candidate, n = f"{base}-{n}", n + 1
    return candidate


def set_skills(resume: Resume, categories: Sequence[SkillsInput]) -> Resume:
    """Replace the skills section with ``categories``, in the order given."""
    if len(categories) > MAX_CATEGORIES:
        raise SkillsError(f"at most {MAX_CATEGORIES} skill categories")
    existing = {c.id for c in resume.skills}
    kept_ids = [c.id for c in categories if c.id is not None]
    unknown = next((i for i in kept_ids if i not in existing), None)
    if unknown:
        raise SkillsError(f"unknown skill category {unknown!r}; reload and try again")
    if len(kept_ids) != len(set(kept_ids)):
        raise SkillsError("a skill category is listed twice")

    labels = [_label(c.label) for c in categories]
    lowered = [label.casefold() for label in labels]
    repeated = next((label for label, low in zip(labels, lowered) if lowered.count(low) > 1), None)
    if repeated:
        raise SkillsError(f"two categories are named {repeated!r}")

    used = _other_ids(resume) | set(kept_ids)
    result: list[SkillCategory] = []
    for category, label in zip(categories, labels):
        category_id = category.id
        if category_id is None:
            category_id = _fresh_id(label, used)
            used.add(category_id)
        result.append(SkillCategory(id=category_id, label=label, items=_items(label, category.items)))
    return Resume.model_validate(resume.model_copy(update={"skills": tuple(result)}).model_dump())
