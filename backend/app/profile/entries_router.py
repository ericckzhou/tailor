"""Entries API: add, edit or remove experience and projects and their bullets,
and replace the skills section.

Like wording edits, every change carries the ``profile_version`` the UI last
saw and is refused with 409 if the profile changed in between. Responses are
the whole updated bank, so the UI can replace what it shows in one step.
"""

from __future__ import annotations

from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path, Request, status
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

from app.lexicon import default_lexicon
from app.models.resume import ID_PATTERN, DateRange, Resume
from app.profile.editing import bank_view
from app.profile.entries import (
    MAX_BULLETS_PER_ENTRY,
    MAX_FIELD_CHARS,
    EntryError,
    EntryNotFound,
    add_bullet,
    add_experience,
    add_project,
    edit_bullet,
    remove_bullet,
    remove_entry,
    update_experience,
    update_project,
)
from app.profile.sections import (
    MAX_CUSTOM_ENTRIES,
    MAX_LINES,
    CustomEntryInput,
    EducationInput,
    add_custom_section,
    add_education,
    remove_custom_section,
    remove_education,
    set_custom_section,
    set_section_order,
    update_education,
)
from app.profile.skills import MAX_CATEGORIES, SkillsError, SkillsInput, set_skills
from app.profile.store import ProfileConflict, ProfileMissing, ProfileStore
from app.profile.variants import MAX_WORDING_CHARS, WordingError

__all__ = ["router"]

router = APIRouter(prefix="/api/profile", tags=["profile"])

EntryId = Annotated[str, Path(pattern=ID_PATTERN, max_length=200)]
Version = Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")]
YearMonth = Annotated[str, StringConstraints(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]
Field120 = Annotated[str, Field(max_length=MAX_FIELD_CHARS * 2)]
BulletText = Annotated[str, Field(max_length=MAX_WORDING_CHARS * 2)]


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")
    profile_version: Version


class _Dated(_Body):
    """Month dates (both or neither) and/or the dates as written ("Summer 2023")."""

    start: YearMonth | None = None
    end: YearMonth | Literal["present"] | None = None
    dates_text: Field120 | None = None

    def dates(self) -> DateRange | None:
        return _month_dates(self.start, self.end)


def _month_dates(start: str | None, end: str | None) -> DateRange | None:
    if start is None and end is None:
        return None
    if start is None or end is None:
        raise HTTPException(422, "give both a start and an end date, or neither")
    try:
        return DateRange(start=start, end=end)
    except ValidationError as exc:
        raise HTTPException(422, "the end date is before the start date") from exc


class EditExperience(_Dated):
    title: Field120
    company: Field120
    location: Field120 | None = None


class EditProject(_Dated):
    name: Field120
    url: Annotated[str, Field(max_length=600)] | None = None
    tech: list[Field120] = Field(default_factory=list, max_length=30)


class _WithBullets(BaseModel):
    bullets: list[BulletText] = Field(default_factory=list, max_length=MAX_BULLETS_PER_ENTRY)


class NewExperience(EditExperience, _WithBullets):
    pass


class NewProject(EditProject, _WithBullets):
    pass


class NewBullet(_Body):
    text: BulletText = Field(min_length=1)


Line = Annotated[str, Field(max_length=MAX_WORDING_CHARS * 2)]
OptionalField = Field120 | None


class EducationBody(_Dated):
    school: Field120
    degree: Field120
    location: OptionalField = None
    details: list[Line] = Field(default_factory=list, max_length=MAX_LINES)

    def data(self) -> EducationInput:
        return EducationInput(school=self.school, degree=self.degree, location=self.location,
                              dates=self.dates(), dates_text=self.dates_text, details=tuple(self.details))


class CustomEntryBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: Annotated[str, StringConstraints(pattern=ID_PATTERN, max_length=200)] | None = None
    heading: OptionalField = None
    subheading: OptionalField = None
    location: OptionalField = None
    start: YearMonth | None = None
    end: YearMonth | Literal["present"] | None = None
    dates_text: OptionalField = None
    lines: list[Line] = Field(default_factory=list, max_length=MAX_LINES)

    def data(self) -> CustomEntryInput:
        dates = _month_dates(self.start, self.end)
        return CustomEntryInput(id=self.id, heading=self.heading, subheading=self.subheading,
                                location=self.location, dates=dates, dates_text=self.dates_text,
                                lines=tuple(self.lines))


class NewSection(_Body):
    title: Field120


class SectionBody(NewSection):
    entries: list[CustomEntryBody] = Field(default_factory=list, max_length=MAX_CUSTOM_ENTRIES)


class OrderBody(_Body):
    order: list[Annotated[str, Field(max_length=220)]] = Field(max_length=40)


class SkillCategoryBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: Annotated[str, StringConstraints(pattern=ID_PATTERN, max_length=200)] | None = None
    label: Annotated[str, Field(max_length=200)]
    items: list[Annotated[str, Field(max_length=200)]] = Field(max_length=80)


class SkillsBody(_Body):
    categories: list[SkillCategoryBody] = Field(max_length=MAX_CATEGORIES)


def _store(request: Request) -> ProfileStore:
    return request.app.state.store


def _apply(request: Request, version: str, change) -> Resume:
    try:
        return _store(request).update(change, expected_version=version)
    except ProfileMissing as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, str(exc)) from exc
    except ProfileConflict as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    except EntryNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"not found: {exc}") from exc
    except (EntryError, WordingError, SkillsError) as exc:
        raise HTTPException(422, str(exc)) from exc


def _created(resume: Resume, created_id: str) -> dict:
    return {**bank_view(resume), "created_id": created_id}


@router.post("/entries/experience", status_code=status.HTTP_201_CREATED)
def create_experience(body: NewExperience, request: Request) -> dict:
    dates = body.dates()
    created: list[str] = []

    def change(resume: Resume) -> Resume:
        updated, entry_id = add_experience(
            resume, title=body.title, company=body.company, location=body.location, dates=dates,
            dates_text=body.dates_text, bullets=body.bullets, on=date.today(), lexicon=default_lexicon(),
        )
        created.append(entry_id)
        return updated

    return _created(_apply(request, body.profile_version, change), created[0])


@router.post("/entries/projects", status_code=status.HTTP_201_CREATED)
def create_project(body: NewProject, request: Request) -> dict:
    dates = body.dates()
    created: list[str] = []

    def change(resume: Resume) -> Resume:
        updated, entry_id = add_project(
            resume, name=body.name, url=body.url, tech=body.tech, dates=dates,
            dates_text=body.dates_text, bullets=body.bullets, on=date.today(), lexicon=default_lexicon(),
        )
        created.append(entry_id)
        return updated

    return _created(_apply(request, body.profile_version, change), created[0])


@router.post("/entries/{entry_id}/bullets", status_code=status.HTTP_201_CREATED)
def create_bullet(entry_id: EntryId, body: NewBullet, request: Request) -> dict:
    created: list[str] = []

    def change(resume: Resume) -> Resume:
        updated, bullet_id = add_bullet(resume, entry_id, body.text, on=date.today(), lexicon=default_lexicon())
        created.append(bullet_id)
        return updated

    return _created(_apply(request, body.profile_version, change), created[0])


@router.post("/entries/{entry_id}/remove")
def delete_entry(entry_id: EntryId, body: _Body, request: Request) -> dict:
    remove = remove_education if entry_id.startswith("edu.") else remove_entry
    return bank_view(_apply(request, body.profile_version, lambda r: remove(r, entry_id)))


@router.post("/entries/education", status_code=status.HTTP_201_CREATED)
def create_education(body: EducationBody, request: Request) -> dict:
    data = body.data()
    created: list[str] = []

    def change(resume: Resume) -> Resume:
        updated, entry_id = add_education(resume, data)
        created.append(entry_id)
        return updated

    return _created(_apply(request, body.profile_version, change), created[0])


@router.put("/entries/education/{entry_id}")
def edit_education(entry_id: EntryId, body: EducationBody, request: Request) -> dict:
    data = body.data()
    return bank_view(_apply(request, body.profile_version, lambda r: update_education(r, entry_id, data)))


@router.post("/sections/custom", status_code=status.HTTP_201_CREATED)
def create_section(body: NewSection, request: Request) -> dict:
    created: list[str] = []

    def change(resume: Resume) -> Resume:
        updated, section_id = add_custom_section(resume, body.title)
        created.append(section_id)
        return updated

    return _created(_apply(request, body.profile_version, change), created[0])


@router.put("/sections/custom/{section_id}")
def edit_section(section_id: EntryId, body: SectionBody, request: Request) -> dict:
    entries = [e.data() for e in body.entries]
    return bank_view(_apply(request, body.profile_version, lambda r: set_custom_section(
        r, section_id, title=body.title, entries=entries)))


@router.post("/sections/custom/{section_id}/remove")
def delete_section(section_id: EntryId, body: _Body, request: Request) -> dict:
    return bank_view(_apply(request, body.profile_version, lambda r: remove_custom_section(r, section_id)))


@router.put("/sections/order")
def reorder_sections(body: OrderBody, request: Request) -> dict:
    return bank_view(_apply(request, body.profile_version, lambda r: set_section_order(r, body.order)))


@router.post("/bullets/{bullet_id}/remove")
def delete_bullet(bullet_id: EntryId, body: _Body, request: Request) -> dict:
    return bank_view(_apply(request, body.profile_version, lambda r: remove_bullet(r, bullet_id)))


@router.put("/skills")
def replace_skills(body: SkillsBody, request: Request) -> dict:
    categories = [SkillsInput(id=c.id, label=c.label, items=tuple(c.items)) for c in body.categories]
    return bank_view(_apply(request, body.profile_version, lambda r: set_skills(r, categories)))


@router.put("/entries/experience/{entry_id}")
def edit_experience(entry_id: EntryId, body: EditExperience, request: Request) -> dict:
    dates = body.dates()
    return bank_view(_apply(request, body.profile_version, lambda r: update_experience(
        r, entry_id, title=body.title, company=body.company, location=body.location, dates=dates,
        dates_text=body.dates_text)))


@router.put("/entries/projects/{entry_id}")
def edit_project(entry_id: EntryId, body: EditProject, request: Request) -> dict:
    dates = body.dates()
    return bank_view(_apply(request, body.profile_version, lambda r: update_project(
        r, entry_id, name=body.name, url=body.url, tech=body.tech, dates=dates, dates_text=body.dates_text)))


@router.put("/bullets/{bullet_id}/text")
def edit_bullet_text(bullet_id: EntryId, body: NewBullet, request: Request) -> dict:
    return bank_view(_apply(request, body.profile_version, lambda r: edit_bullet(
        r, bullet_id, body.text, on=date.today(), lexicon=default_lexicon())))
