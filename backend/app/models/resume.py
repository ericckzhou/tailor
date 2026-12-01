"""Canonical resume schema.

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
    location: NonEmpty
    email: NonEmpty
    phone: str | None = None
    links: tuple[Link, ...] = ()


class SectionTitles(Frozen):
    education: str = "Education"
    experience: str = "Experience"
    projects: str = "Projects"
    skills: str = "Technical Skills"


class Education(Frozen):
    id: Id
    school: NonEmpty
    location: NonEmpty
    degree: NonEmpty
    dates: DateRange


class Experience(Frozen):
    id: Id
    title: NonEmpty
    company: NonEmpty
    location: NonEmpty
    dates: DateRange
    bullets: tuple[Bullet, ...] = ()


class Project(Frozen):
    id: Id
    name: NonEmpty
    url: str | None = None
    tech: tuple[NonEmpty, ...] = ()
    dates: DateRange
    bullets: tuple[Bullet, ...] = ()


class SkillCategory(Frozen):
    id: Id
    label: NonEmpty
    items: tuple[NonEmpty, ...]


SectionKey = Literal["education", "experience", "projects", "skills"]
DEFAULT_SECTION_ORDER: tuple[SectionKey, ...] = ("education", "experience", "projects", "skills")


class Resume(Frozen):
    schema_version: Literal[1] = 1
    header: Header
    sections: SectionTitles = SectionTitles()
    section_order: tuple[SectionKey, ...] = DEFAULT_SECTION_ORDER
    education: tuple[Education, ...] = ()
    experience: tuple[Experience, ...] = ()
    projects: tuple[Project, ...] = ()
    skills: tuple[SkillCategory, ...] = ()

    def all_bullets(self) -> tuple[Bullet, ...]:
        return tuple(b for entry in (*self.experience, *self.projects) for b in entry.bullets)

    @model_validator(mode="after")
    def _unique_ids(self) -> "Resume":
        if len(self.section_order) != len(set(self.section_order)):
            raise ValueError(f"duplicate section in section_order: {self.section_order}")
        seen: set[str] = set()

        def add(identifier: str) -> None:
            if identifier in seen:
                raise ValueError(f"duplicate id: {identifier}")
            seen.add(identifier)

        for entry in (*self.education, *self.experience, *self.projects, *self.skills):
            add(entry.id)
        for bullet in self.all_bullets():
            add(bullet.id)
            for claim in bullet.claims:
                add(claim.id)
        return self
