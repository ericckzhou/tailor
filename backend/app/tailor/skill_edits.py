"""Skill lists for this one tailored resume only, keyed by skill category id.

The user's own edit of a category (reorder, remove, add), validated at the API
boundary and never saved to the profile. An empty list leaves the category out.
"""

from __future__ import annotations

from typing import Annotated

from pydantic import AfterValidator, Field, StringConstraints

from app.models.resume import ID_PATTERN
from app.profile.markup import MarkupError, markup_to_tex

__all__ = ["MAX_SKILL_CHARS", "MAX_SKILL_ITEMS", "SkillEdits", "normalize_skill"]

MAX_SKILL_CHARS = 80
MAX_SKILL_ITEMS = 40
MAX_CATEGORIES = 20


def normalize_skill(text: str) -> str:
    """Collapse whitespace; one non-empty skill without commas, whose markup converts."""
    clean = " ".join(text.split())
    if not clean:
        raise ValueError("skill is empty")
    if len(clean) > MAX_SKILL_CHARS:
        raise ValueError(f"skill is longer than {MAX_SKILL_CHARS} characters")
    if "," in clean:
        raise ValueError("a skill cannot contain a comma; list each skill separately")
    try:
        markup_to_tex(clean)
    except MarkupError as exc:
        raise ValueError(f"unsupported formatting: {exc}") from exc
    return clean


CategoryId = Annotated[str, StringConstraints(pattern=ID_PATTERN, max_length=200)]
Skill = Annotated[str, AfterValidator(normalize_skill)]
SkillEdits = Annotated[
    dict[CategoryId, Annotated[list[Skill], Field(max_length=MAX_SKILL_ITEMS)]],
    Field(max_length=MAX_CATEGORIES),
]
