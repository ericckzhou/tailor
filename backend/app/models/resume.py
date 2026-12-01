"""Canonical resume schema.

Schema 2 added custom sections, education details, dates kept as written
(``dates_text``) and optional locations. A schema 1 profile is a subset of
schema 2 and is upgraded on load.

Every entry, bullet, claim and wording variant carries a permanent ID. All
models are frozen: changes are made with ``model_copy(update=...)``, which
returns a new object.
"""

from __future__ import annotations

import hashlib
from typing import Annotated, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

ID_PATTERN = r"^[a-z0-9]+(?:[.-][a-z0-9]+)*$"
Id = Annotated[str, StringConstraints(pattern=ID_PATTERN)]
YearMonth = Annotated[str, StringConstraints(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]
IsoDate = Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}$")]
NonEmpty = Annotated[str, StringConstraints(min_length=1)]

ScopeLevel = Literal["contributed", "built", "owned", "led"]


class Frozen(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


def text_sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class DateRange(Frozen):
    start: YearMonth
    end: Union[YearMonth, Literal["present"]]

    @model_validator(mode="after")
    def _ordered(self) -> "DateRange":
        if self.end != "present" and self.end < self.start:
            raise ValueError(f"date range ends ({self.end}) before it starts ({self.start})")
        return self


class MetricClaim(Frozen):
    id: Id
    kind: Literal["metric"] = "metric"
    value: NonEmpty
    about: str = ""


class TechClaim(Frozen):
    id: Id
    kind: Literal["tech"] = "tech"
    values: tuple[NonEmpty, ...]


class ScopeClaim(Frozen):
    id: Id
    kind: Literal["scope"] = "scope"
    level: ScopeLevel


Claim = Annotated[Union[MetricClaim, TechClaim, ScopeClaim], Field(discriminator="kind")]


class Approval(Frozen):
    at: IsoDate
    by: Literal["user", "import"]
    sha256: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]


class Variant(Frozen):
    id: Id
    text: NonEmpty
    approval: Approval | None = None

    @property
    def is_approved(self) -> bool:
        """Approved only if the text is unchanged since it was approved."""
        return self.approval is not None and self.approval.sha256 == text_sha256(self.text)


class Bullet(Frozen):
    id: Id
    claims: tuple[Claim, ...]
    variants: tuple[Variant, ...] = Field(min_length=1)
    tags: tuple[str, ...] = ()
    retired: bool = False
    # The wording tailoring uses unless one is picked for a resume; None means the best match.
    preferred: Id | None = None

    @model_validator(mode="after")
    def _unique_variants(self) -> "Bullet":
        ids = [v.id for v in self.variants]
        if len(ids) != len(set(ids)):
            raise ValueError(f"duplicate variant id in bullet {self.id}")
        if self.preferred is not None and self.preferred not in ids:
            raise ValueError(f"preferred wording {self.preferred} is not a wording of bullet {self.id}")
        return self


class Link(Frozen):
    label: NonEmpty
    url: NonEmpty


class Header(Frozen):
    name: NonEmpty
    location: NonEmpty | None = None
    email: NonEmpty
    phone: str | None = None
    links: tuple[Link, ...] = ()


class SectionTitles(Frozen):
    education: str = "Education"
    experience: str = "Experience"
    projects: str = "Projects"
    skills: str = "Technical Skills"


# Dated entries carry ``dates``, set only when the dates are known to the month, and
# ``dates_text``, the dates exactly as written ("Summer 2023", "2021"); either, both or
# neither. The fields are declared per class so resume.yml keeps its field order.


class Education(Frozen):
    id: Id
    school: NonEmpty
    location: NonEmpty | None = None
    degree: NonEmpty
    dates: DateRange | None = None
    dates_text: NonEmpty | None = None
    # GPA, coursework, honours: lines kept as written, never tailored.
    details: tuple[NonEmpty, ...] = ()


class Experience(Frozen):
    id: Id
    title: NonEmpty
    company: NonEmpty
    location: NonEmpty | None = None
    dates: DateRange | None = None
    dates_text: NonEmpty | None = None
    bullets: tuple[Bullet, ...] = ()


class Project(Frozen):
    id: Id
    name: NonEmpty
    url: str | None = None
    tech: tuple[NonEmpty, ...] = ()
    dates: DateRange | None = None
    dates_text: NonEmpty | None = None
    bullets: tuple[Bullet, ...] = ()


class SkillCategory(Frozen):
    id: Id
    label: NonEmpty
    items: tuple[NonEmpty, ...]


class CustomEntry(Frozen):
    """An entry in a section Tailor has no built-in kind for (Leadership, Awards...).

    Its lines are kept and rendered as written: they are not bullets, so
    tailoring, scoring and rewording never use them.
    """

    id: Id
    heading: NonEmpty | None = None
    subheading: NonEmpty | None = None
    location: NonEmpty | None = None
    dates: DateRange | None = None
    dates_text: NonEmpty | None = None
    lines: tuple[NonEmpty, ...] = ()

    @model_validator(mode="after")
    def _has_content(self) -> "CustomEntry":
        if self.heading is None and not self.lines:
            raise ValueError(f"custom entry {self.id} has neither a heading nor any lines")
        return self


class CustomSection(Frozen):
    id: Id
    title: NonEmpty
    entries: tuple[CustomEntry, ...] = ()


SectionKey = Literal["education", "experience", "projects", "skills"]
DEFAULT_SECTION_ORDER: tuple[SectionKey, ...] = ("education", "experience", "projects", "skills")
CUSTOM_PREFIX = "custom:"
# A built-in section, or "custom:<section id>".
SectionRef = Annotated[
    str, StringConstraints(pattern=r"^(education|experience|projects|skills|custom:[a-z0-9]+(?:[.-][a-z0-9]+)*)$")
]
SCHEMA_VERSION = 2


def custom_ref(section_id: str) -> str:
    return f"{CUSTOM_PREFIX}{section_id}"


class Resume(Frozen):
    schema_version: Literal[2] = SCHEMA_VERSION
    header: Header
    sections: SectionTitles = SectionTitles()
    # Built-in sections missing from here render after the listed ones; every custom section must be listed.
    section_order: tuple[SectionRef, ...] = DEFAULT_SECTION_ORDER
    education: tuple[Education, ...] = ()
    experience: tuple[Experience, ...] = ()
    projects: tuple[Project, ...] = ()
    skills: tuple[SkillCategory, ...] = ()
    custom: tuple[CustomSection, ...] = ()

    @model_validator(mode="before")
    @classmethod
    def _upgrade(cls, data: object) -> object:
        """Schema 1 is a subset of schema 2: only the version number changes."""
        if isinstance(data, dict) and data.get("schema_version") == 1:
            return {**data, "schema_version": SCHEMA_VERSION}
        return data

    def all_bullets(self) -> tuple[Bullet, ...]:
        """The bullets tailoring picks from. Custom-section lines are not among them."""
        return tuple(b for entry in (*self.experience, *self.projects) for b in entry.bullets)

    @model_validator(mode="after")
    def _unique_ids(self) -> "Resume":
        if len(self.section_order) != len(set(self.section_order)):
            raise ValueError(f"duplicate section in section_order: {self.section_order}")
        custom_refs = {custom_ref(s.id) for s in self.custom}
        listed = {ref for ref in self.section_order if ref.startswith(CUSTOM_PREFIX)}
        if listed - custom_refs:
            raise ValueError(f"section_order names sections that do not exist: {sorted(listed - custom_refs)}")
        if custom_refs - listed:
            raise ValueError(f"custom sections missing from section_order: {sorted(custom_refs - listed)}")
        seen: set[str] = set()

        def add(identifier: str) -> None:
            if identifier in seen:
                raise ValueError(f"duplicate id: {identifier}")
            seen.add(identifier)

        for entry in (*self.education, *self.experience, *self.projects, *self.skills):
            add(entry.id)
        for section in self.custom:
            add(section.id)
            for custom_entry in section.entries:
                add(custom_entry.id)
        for bullet in self.all_bullets():
            add(bullet.id)
            for claim in bullet.claims:
                add(claim.id)
        return self
