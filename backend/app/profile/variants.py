"""Edit the wordings of a bullet: add, remove, pick the default, retire.

Rules:
* A new wording must convert to LaTeX losslessly and pass fact-check against
  the bullet's claims. Adding it is the user's approval, so it is stored as
  approved by "user".
* The first wording is the one the untailored resume prints (and the one
  reproduction verification compares), so it cannot be removed.
* The preferred wording is the default tailoring uses for the bullet; it
  never changes what the untailored resume prints. Removing it clears it.
* Every function returns a new ``Resume``; nothing is mutated.
"""

from __future__ import annotations

from datetime import date

from app.lexicon import Lexicon
from app.models.resume import Approval, Bullet, Experience, Project, Resume, Variant, text_sha256
from app.profile.markup import MarkupError, markup_to_tex
from app.tailor.factcheck import Violation, check_wording

__all__ = [
    "MAX_WORDING_CHARS",
    "BulletNotFound",
    "VariantNotFound",
    "WordingError",
    "WordingRejected",
    "add_variant",
    "find_bullet",
    "normalize_wording",
    "remove_variant",
    "set_preferred",
    "set_retired",
]

MAX_WORDING_CHARS = 600


class BulletNotFound(LookupError):
    pass


class VariantNotFound(LookupError):
    pass


class WordingError(ValueError):
    """The wording is malformed, a duplicate, or the change is not allowed."""


class WordingRejected(ValueError):
    """The wording states something the bullet's claims do not support."""

    def __init__(self, violations: tuple[Violation, ...]) -> None:
        super().__init__("; ".join(v.message for v in violations))
        self.violations = violations


def normalize_wording(text: str) -> str:
    """Collapse whitespace and check the markup converts cleanly."""
    clean = " ".join(text.split())
    if not clean:
        raise WordingError("wording is empty")
    if len(clean) > MAX_WORDING_CHARS:
        raise WordingError(f"wording is longer than {MAX_WORDING_CHARS} characters")
    try:
        markup_to_tex(clean)
    except MarkupError as exc:
        raise WordingError(f"unsupported formatting: {exc}") from exc
    return clean


def find_bullet(resume: Resume, bullet_id: str) -> Bullet:
    for bullet in resume.all_bullets():
        if bullet.id == bullet_id:
            return bullet
    raise BulletNotFound(bullet_id)


def _replace_bullet(resume: Resume, updated: Bullet) -> Resume:
    def swap(entry: Experience | Project):
        if all(b.id != updated.id for b in entry.bullets):
            return entry
        return entry.model_copy(update={"bullets": tuple(updated if b.id == updated.id else b for b in entry.bullets)})

    changed = resume.model_copy(
        update={
            "experience": tuple(swap(e) for e in resume.experience),
            "projects": tuple(swap(p) for p in resume.projects),
        }
    )
    return Resume.model_validate(changed.model_dump())


def _next_variant_id(bullet: Bullet) -> str:
    numbers = [int(v.id[1:]) for v in bullet.variants if v.id[:1] == "v" and v.id[1:].isdigit()]
    return f"v{max(numbers, default=0) + 1}"


def add_variant(resume: Resume, bullet_id: str, text: str, *, on: date, lexicon: Lexicon) -> tuple[Resume, Variant]:
    bullet = find_bullet(resume, bullet_id)
    clean = normalize_wording(text)
    if any(v.text == clean for v in bullet.variants):
        raise WordingError("this bullet already has that wording")
    violations = check_wording(bullet, clean, lexicon)
    if violations:
        raise WordingRejected(violations)
    variant = Variant(
        id=_next_variant_id(bullet),
        text=clean,
        approval=Approval(at=on.isoformat(), by="user", sha256=text_sha256(clean)),
    )
    updated = bullet.model_copy(update={"variants": (*bullet.variants, variant)})
    return _replace_bullet(resume, updated), variant


def remove_variant(resume: Resume, bullet_id: str, variant_id: str) -> Resume:
    bullet = find_bullet(resume, bullet_id)
    ids = [v.id for v in bullet.variants]
    if variant_id not in ids:
        raise VariantNotFound(variant_id)
    if ids.index(variant_id) == 0:
        raise WordingError("the original wording cannot be removed")
    remaining = tuple(v for v in bullet.variants if v.id != variant_id)
    preferred = None if bullet.preferred == variant_id else bullet.preferred
    return _replace_bullet(resume, bullet.model_copy(update={"variants": remaining, "preferred": preferred}))


def set_preferred(resume: Resume, bullet_id: str, variant_id: str | None) -> Resume:
    """Make ``variant_id`` the bullet's default wording for tailoring; None goes back to the best match."""
    bullet = find_bullet(resume, bullet_id)
    if variant_id is not None and all(v.id != variant_id for v in bullet.variants):
        raise VariantNotFound(variant_id)
    if bullet.preferred == variant_id:
        return resume
    return _replace_bullet(resume, bullet.model_copy(update={"preferred": variant_id}))


def set_retired(resume: Resume, bullet_id: str, retired: bool) -> Resume:
    bullet = find_bullet(resume, bullet_id)
    if bullet.retired == retired:
        return resume
    return _replace_bullet(resume, bullet.model_copy(update={"retired": retired}))
