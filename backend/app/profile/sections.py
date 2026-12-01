"""Edit what tailoring never picks from: education, custom sections and the section order.

Custom sections (Leadership, Awards, ...) hold entries whose lines are kept and
rendered as written. A section is replaced whole, like the skills section: an
entry sent with an id it already has keeps it, one sent without gets a new id,
and the order sent is the order shown.

Every function returns a new ``Resume``; nothing is mutated.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass

from app.latex.render import section_order
from app.models.resume import CustomEntry, CustomSection, DateRange, Education, Resume, custom_ref
from app.profile.entries import MAX_FIELD_CHARS, EntryError, EntryNotFound, _recency
from app.profile.markup import MarkupError, markup_to_plain, markup_to_tex
from app.profile.variants import MAX_WORDING_CHARS

__all__ = [
    "MAX_CUSTOM_ENTRIES",
    "MAX_CUSTOM_SECTIONS",
    "MAX_LINES",
    "CustomEntryInput",
    "EducationInput",
    "add_custom_section",
    "add_education",
    "remove_custom_section",
    "remove_education",
    "set_custom_section",
    "set_section_order",
    "update_education",
]

MAX_CUSTOM_SECTIONS = 10
MAX_CUSTOM_ENTRIES = 30
MAX_LINES = 15


@dataclass(frozen=True)
class EducationInput:
    school: str
    degree: str
    location: str | None = None
    dates: DateRange | None = None
    dates_text: str | None = None
    details: tuple[str, ...] = ()


@dataclass(frozen=True)
class CustomEntryInput:
    heading: str | None = None
    subheading: str | None = None
    location: str | None = None
    dates: DateRange | None = None
    dates_text: str | None = None
    lines: tuple[str, ...] = ()
    id: str | None = None


# -- validation -------------------------------------------------------------
def _text(value: str, label: str, limit: int) -> str:
    clean = " ".join(value.split())
    if not clean:
        raise EntryError(f"{label} is required")
    if len(clean) > limit:
        raise EntryError(f"{label} is longer than {limit} characters")
    try:
        markup_to_tex(clean)
    except MarkupError as exc:
        raise EntryError(f"{label} has unsupported formatting: {exc}") from exc
    return clean


def _field(value: str, label: str) -> str:
    return _text(value, label, MAX_FIELD_CHARS)


def _optional(value: str | None, label: str) -> str | None:
    return _field(value, label) if value and value.strip() else None


def _lines(values: Sequence[str], label: str) -> tuple[str, ...]:
    lines = tuple(_text(v, label, MAX_WORDING_CHARS) for v in values if v.strip())
    if len(lines) > MAX_LINES:
        raise EntryError(f"at most {MAX_LINES} lines per entry")
    return lines


# -- ids ----------------------------------------------------------------------
def _slug(text: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", markup_to_plain(text)).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-") or "entry"


def _used_ids(resume: Resume) -> set[str]:
    used = {e.id for e in (*resume.education, *resume.experience, *resume.projects, *resume.skills)}
    for section in resume.custom:
        used.add(section.id)
        used.update(e.id for e in section.entries)
    for bullet in resume.all_bullets():
        used.add(bullet.id)
        used.update(c.id for c in bullet.claims)
    return used


def _fresh_id(used: set[str], prefix: str, text: str) -> str:
    base = f"{prefix}.{_slug(text)}"
    candidate, n = base, 2
    while candidate in used:
        candidate, n = f"{base}-{n}", n + 1
    used.add(candidate)
    return candidate


def _validated(resume: Resume) -> Resume:
    return Resume.model_validate(resume.model_dump())


# -- education ----------------------------------------------------------------
def _education(entry_id: str, data: EducationInput) -> Education:
    return Education(
        id=entry_id,
        school=_field(data.school, "school"),
        degree=_field(data.degree, "degree"),
        location=_optional(data.location, "location"),
        dates=data.dates,
        dates_text=_optional(data.dates_text, "dates"),
        details=_lines(data.details, "detail"),
    )


def add_education(resume: Resume, data: EducationInput) -> tuple[Resume, str]:
    """Placed most recent first: before the first entry that ended earlier."""
    entry_id = _fresh_id(_used_ids(resume), "edu", data.school)
    entry = _education(entry_id, data)
    key = _recency(entry.dates)
    entries = resume.education
    index = next((i for i, e in enumerate(entries) if _recency(e.dates) < key), len(entries))
    updated = (*entries[:index], entry, *entries[index:])
    return _validated(resume.model_copy(update={"education": updated})), entry_id


def update_education(resume: Resume, entry_id: str, data: EducationInput) -> Resume:
    """Change an education entry where it stands; its id stays."""
    if not any(e.id == entry_id for e in resume.education):
        raise EntryNotFound(entry_id)
    entries = tuple(_education(entry_id, data) if e.id == entry_id else e for e in resume.education)
    return _validated(resume.model_copy(update={"education": entries}))


def remove_education(resume: Resume, entry_id: str) -> Resume:
    if not any(e.id == entry_id for e in resume.education):
        raise EntryNotFound(entry_id)
    return _validated(resume.model_copy(update={"education": tuple(e for e in resume.education if e.id != entry_id)}))


# -- custom sections ----------------------------------------------------------
def _find_section(resume: Resume, section_id: str) -> CustomSection:
    section = next((s for s in resume.custom if s.id == section_id), None)
    if section is None:
        raise EntryNotFound(section_id)
    return section


def add_custom_section(resume: Resume, title: str) -> tuple[Resume, str]:
    if len(resume.custom) >= MAX_CUSTOM_SECTIONS:
        raise EntryError(f"at most {MAX_CUSTOM_SECTIONS} custom sections")
    clean = _field(title, "section title")
    section_id = _fresh_id(_used_ids(resume), "sec", clean)
    updated = resume.model_copy(
        update={
            "custom": (*resume.custom, CustomSection(id=section_id, title=clean)),
            "section_order": (*section_order(resume), custom_ref(section_id)),
        }
    )
    return _validated(updated), section_id


def _custom_entry(entry_id: str, data: CustomEntryInput) -> CustomEntry:
    heading = _optional(data.heading, "heading")
    lines = _lines(data.lines, "line")
    if heading is None and not lines:
        raise EntryError("every entry needs a heading or at least one line")
    return CustomEntry(
        id=entry_id,
        heading=heading,
        subheading=_optional(data.subheading, "subheading"),
        location=_optional(data.location, "location"),
        dates=data.dates,
        dates_text=_optional(data.dates_text, "dates"),
        lines=lines,
    )


def set_custom_section(
    resume: Resume, section_id: str, *, title: str, entries: Sequence[CustomEntryInput]
) -> Resume:
    """Replace a custom section's title and entries (in the order given)."""
    section = _find_section(resume, section_id)
    if len(entries) > MAX_CUSTOM_ENTRIES:
        raise EntryError(f"at most {MAX_CUSTOM_ENTRIES} entries per section")
    own = {e.id for e in section.entries}
    used = _used_ids(resume) - own
    built: list[CustomEntry] = []
    for data in entries:
        if data.id is not None and data.id not in own:
            raise EntryNotFound(data.id)
        if data.id is not None and data.id in used:
            raise EntryError(f"entry {data.id} is listed twice")
        entry_id = data.id or _fresh_id(used, "item", data.heading or (data.lines[0] if data.lines else "entry"))
        used.add(entry_id)
        built.append(_custom_entry(entry_id, data))
    updated = section.model_copy(update={"title": _field(title, "section title"), "entries": tuple(built)})
    custom = tuple(updated if s.id == section_id else s for s in resume.custom)
    return _validated(resume.model_copy(update={"custom": custom}))


def remove_custom_section(resume: Resume, section_id: str) -> Resume:
    _find_section(resume, section_id)
    ref = custom_ref(section_id)
    return _validated(
        resume.model_copy(
            update={
                "custom": tuple(s for s in resume.custom if s.id != section_id),
                "section_order": tuple(r for r in resume.section_order if r != ref),
            }
        )
    )


def set_section_order(resume: Resume, order: Sequence[str]) -> Resume:
    """Reorder every section, built-in and custom. ``order`` must list each exactly once."""
    current = section_order(resume)
    if len(order) != len(set(order)) or set(order) != set(current):
        raise EntryError(f"the new order must list each of these sections once: {', '.join(current)}")
    return _validated(resume.model_copy(update={"section_order": tuple(order)}))
