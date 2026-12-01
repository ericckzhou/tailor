"""Grow and edit the experience and project bank: add, change or remove entries and bullets.

New bullets are approved by the user as written. Their fact-check claims are
derived from their own text, exactly as imported bullets' are, so later
wordings and rewordings are checked against what the user actually stated.

Every function returns a new ``Resume``; nothing is mutated.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from datetime import date

from app.latex.claims import derive_claims
from app.lexicon import Lexicon
from app.models.resume import (
    Approval,
    Bullet,
    DateRange,
    Experience,
    Project,
    Resume,
    Variant,
    text_sha256,
)
from app.profile.markup import MarkupError, markup_to_plain, markup_to_tex
from app.profile.variants import WordingError, normalize_wording

__all__ = [
    "MAX_BULLETS_PER_ENTRY",
    "MAX_FIELD_CHARS",
    "EntryError",
    "EntryNotFound",
    "add_bullet",
    "add_experience",
    "add_project",
    "edit_bullet",
    "remove_bullet",
    "remove_entry",
    "update_experience",
    "update_project",
]

MAX_FIELD_CHARS = 120
MAX_URL_CHARS = 300
MAX_TECH = 15
MAX_BULLETS_PER_ENTRY = 15

Entry = Experience | Project


class EntryNotFound(LookupError):
    pass


class EntryError(ValueError):
    """A heading field is missing or malformed, or the change is not allowed."""


# -- validation -------------------------------------------------------------
def _field(value: str, label: str) -> str:
    clean = " ".join(value.split())
    if not clean:
        raise EntryError(f"{label} is required")
    if len(clean) > MAX_FIELD_CHARS:
        raise EntryError(f"{label} is longer than {MAX_FIELD_CHARS} characters")
    try:
        markup_to_tex(clean)
    except MarkupError as exc:
        raise EntryError(f"{label} has unsupported formatting: {exc}") from exc
    return clean


def _url(value: str | None) -> str | None:
    if value is None or not value.strip():
        return None
    url = value.strip()
    if len(url) > MAX_URL_CHARS:
        raise EntryError(f"link is longer than {MAX_URL_CHARS} characters")
    if not re.match(r"^https?://", url, re.IGNORECASE):
        raise EntryError("link must start with http:// or https://")
    if any(ch.isspace() or ch in "{}\\" for ch in url):
        raise EntryError("link contains spaces or characters LaTeX cannot print")
    return url


def _tech(values: Sequence[str]) -> tuple[str, ...]:
    cleaned = [_field(v, "technology") for v in values if v.strip()]
    if len(cleaned) > MAX_TECH:
        raise EntryError(f"at most {MAX_TECH} technologies per project")
    return tuple(dict.fromkeys(cleaned))


# -- ids ----------------------------------------------------------------------
def _slug(text: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", markup_to_plain(text)).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-") or "entry"


def _used_ids(resume: Resume) -> set[str]:
    used = {e.id for e in (*resume.education, *resume.experience, *resume.projects, *resume.skills)}
    for bullet in resume.all_bullets():
        used.add(bullet.id)
        used.update(c.id for c in bullet.claims)
    return used


def _entry_slug(resume: Resume, text: str) -> str:
    """A slug no entry or bullet uses yet, so ``exp.<slug>``/``b.<slug>.<n>`` are free."""
    used = _used_ids(resume)
    taken = {i.split(".", 1)[1] for i in used if i.startswith(("exp.", "proj."))}
    taken |= {i.split(".")[1] for i in used if i.startswith("b.") and i.count(".") >= 2}
    base = _slug(text)
    candidate, n = base, 2
    while candidate in taken:
        candidate, n = f"{base}-{n}", n + 1
    return candidate


def _next_bullet_id(resume: Resume, entry: Entry) -> str:
    slug = entry.id.split(".", 1)[1]
    numbers = [int(b.id.rsplit(".", 1)[1]) for b in entry.bullets if b.id.rsplit(".", 1)[-1].isdigit()]
    used = _used_ids(resume)
    n = max(numbers, default=0) + 1
    while f"b.{slug}.{n}" in used:
        n += 1
    return f"b.{slug}.{n}"


# -- bullets ------------------------------------------------------------------
def _new_bullet(bullet_id: str, text: str, on: date, lexicon: Lexicon) -> Bullet:
    clean = normalize_wording(text)
    approval = Approval(at=on.isoformat(), by="user", sha256=text_sha256(clean))
    return Bullet(
        id=bullet_id,
        claims=derive_claims(bullet_id, markup_to_plain(clean), lexicon),
        variants=(Variant(id="v1", text=clean, approval=approval),),
    )


def _bullets(slug: str, texts: Sequence[str], on: date, lexicon: Lexicon) -> tuple[Bullet, ...]:
    texts = [t for t in texts if t.strip()]
    if len(texts) > MAX_BULLETS_PER_ENTRY:
        raise EntryError(f"at most {MAX_BULLETS_PER_ENTRY} bullets per entry")
    bullets = tuple(_new_bullet(f"b.{slug}.{i}", t, on, lexicon) for i, t in enumerate(texts, start=1))
    seen = [b.variants[0].text for b in bullets]
    if len(seen) != len(set(seen)):
        raise WordingError("two bullets have the same wording")
    return bullets


# -- placement ----------------------------------------------------------------
def _recency(dates: DateRange | None) -> tuple[str, str]:
    """Sort key, most recent first; entries without month dates go last."""
    if dates is None:
        return ("", "")
    return ("9999-99" if dates.end == "present" else dates.end, dates.start)


def _optional(value: str | None, label: str) -> str | None:
    return _field(value, label) if value and value.strip() else None


def _insert_by_date(entries: tuple[Entry, ...], new: Entry) -> tuple[Entry, ...]:
    """Most recent first: before the first entry that ended earlier."""
    key = _recency(new.dates)
    index = next((i for i, e in enumerate(entries) if _recency(e.dates) < key), len(entries))
    return (*entries[:index], new, *entries[index:])


def _validated(resume: Resume) -> Resume:
    return Resume.model_validate(resume.model_dump())


# -- public API ---------------------------------------------------------------
def add_experience(
    resume: Resume,
    *,
    title: str,
    company: str,
    location: str | None,
    dates: DateRange | None,
    bullets: Sequence[str],
    on: date,
    lexicon: Lexicon,
    dates_text: str | None = None,
) -> tuple[Resume, str]:
    company_text = _field(company, "company")
    slug = _entry_slug(resume, company_text)
    entry = Experience(
        id=f"exp.{slug}",
        title=_field(title, "title"),
        company=company_text,
        location=_optional(location, "location"),
        dates=dates,
        dates_text=_optional(dates_text, "dates"),
        bullets=_bullets(slug, bullets, on, lexicon),
    )
    updated = resume.model_copy(update={"experience": _insert_by_date(resume.experience, entry)})
    return _validated(updated), entry.id


def add_project(
    resume: Resume,
    *,
    name: str,
    url: str | None,
    tech: Sequence[str],
    dates: DateRange | None,
    bullets: Sequence[str],
    on: date,
    lexicon: Lexicon,
    dates_text: str | None = None,
) -> tuple[Resume, str]:
    name_text = _field(name, "project name")
    slug = _entry_slug(resume, name_text)
    entry = Project(
        id=f"proj.{slug}",
        name=name_text,
        url=_url(url),
        tech=_tech(tech),
        dates=dates,
        dates_text=_optional(dates_text, "dates"),
        bullets=_bullets(slug, bullets, on, lexicon),
    )
    updated = resume.model_copy(update={"projects": _insert_by_date(resume.projects, entry)})
    return _validated(updated), entry.id


def _find_entry(resume: Resume, entry_id: str) -> Entry:
    for entry in (*resume.experience, *resume.projects):
        if entry.id == entry_id:
            return entry
    raise EntryNotFound(entry_id)


def _replace_entry(resume: Resume, updated: Entry) -> Resume:
    def swap(entries):
        return tuple(updated if e.id == updated.id else e for e in entries)

    return _validated(
        resume.model_copy(update={"experience": swap(resume.experience), "projects": swap(resume.projects)})
    )


def add_bullet(resume: Resume, entry_id: str, text: str, *, on: date, lexicon: Lexicon) -> tuple[Resume, str]:
    entry = _find_entry(resume, entry_id)
    if len(entry.bullets) >= MAX_BULLETS_PER_ENTRY:
        raise EntryError(f"at most {MAX_BULLETS_PER_ENTRY} bullets per entry")
    bullet = _new_bullet(_next_bullet_id(resume, entry), text, on, lexicon)
    wording = bullet.variants[0].text
    if any(v.text == wording for b in entry.bullets for v in b.variants):
        raise WordingError("this entry already has that wording")
    updated = entry.model_copy(update={"bullets": (*entry.bullets, bullet)})
    return _replace_entry(resume, updated), bullet.id


def remove_entry(resume: Resume, entry_id: str) -> Resume:
    _find_entry(resume, entry_id)
    return _validated(
        resume.model_copy(
            update={
                "experience": tuple(e for e in resume.experience if e.id != entry_id),
                "projects": tuple(p for p in resume.projects if p.id != entry_id),
            }
        )
    )


def remove_bullet(resume: Resume, bullet_id: str) -> Resume:
    for entry in (*resume.experience, *resume.projects):
        if any(b.id == bullet_id for b in entry.bullets):
            remaining = tuple(b for b in entry.bullets if b.id != bullet_id)
            return _replace_entry(resume, entry.model_copy(update={"bullets": remaining}))
    raise EntryNotFound(bullet_id)


def _replace_heading(resume: Resume, entry: Entry, updated: Entry) -> Resume:
    """Swap in ``updated``; if its dates changed, move it to its place by date."""
    if _recency(updated.dates) == _recency(entry.dates):
        return _replace_entry(resume, updated)
    field = "experience" if isinstance(entry, Experience) else "projects"
    others = tuple(e for e in getattr(resume, field) if e.id != entry.id)
    return _validated(resume.model_copy(update={field: _insert_by_date(others, updated)}))


def update_experience(
    resume: Resume, entry_id: str, *, title: str, company: str, location: str | None, dates: DateRange | None,
    dates_text: str | None = None,
) -> Resume:
    """Change a job's heading; its id and bullets stay as they are."""
    entry = _find_entry(resume, entry_id)
    if not isinstance(entry, Experience):
        raise EntryNotFound(entry_id)
    updated = entry.model_copy(
        update={"title": _field(title, "title"), "company": _field(company, "company"),
                "location": _optional(location, "location"), "dates": dates,
                "dates_text": _optional(dates_text, "dates")}
    )
    return _replace_heading(resume, entry, updated)


def update_project(
    resume: Resume, entry_id: str, *, name: str, url: str | None, tech: Sequence[str], dates: DateRange | None,
    dates_text: str | None = None,
) -> Resume:
    """Change a project's heading; its id and bullets stay as they are."""
    entry = _find_entry(resume, entry_id)
    if not isinstance(entry, Project):
        raise EntryNotFound(entry_id)
    updated = entry.model_copy(
        update={"name": _field(name, "project name"), "url": _url(url), "tech": _tech(tech), "dates": dates,
                "dates_text": _optional(dates_text, "dates")}
    )
    return _replace_heading(resume, entry, updated)


def edit_bullet(resume: Resume, bullet_id: str, text: str, *, on: date, lexicon: Lexicon) -> Resume:
    """Rewrite a bullet's original wording, approved by the user as written.

    Its facts are re-derived from the new text, as for a new bullet. Other
    wordings are kept; any that now state facts the bullet no longer claims
    are flagged and never used by tailoring.
    """
    for entry in (*resume.experience, *resume.projects):
        bullet = next((b for b in entry.bullets if b.id == bullet_id), None)
        if bullet is None:
            continue
        clean = normalize_wording(text)
        original = bullet.variants[0]
        if clean == original.text:
            return resume
        if any(v.text == clean for v in bullet.variants[1:]):
            raise WordingError("another wording of this bullet already says that")
        approval = Approval(at=on.isoformat(), by="user", sha256=text_sha256(clean))
        updated = bullet.model_copy(
            update={
                "claims": derive_claims(bullet.id, markup_to_plain(clean), lexicon),
                "variants": (original.model_copy(update={"text": clean, "approval": approval}), *bullet.variants[1:]),
            }
        )
        bullets = tuple(updated if b.id == bullet_id else b for b in entry.bullets)
        return _replace_entry(resume, entry.model_copy(update={"bullets": bullets}))
    raise EntryNotFound(bullet_id)
