"""The draft an AI extraction produces: every value is a quote of the source.

A draft is lenient (any field may be missing) and is never a ``Resume`` until
the user approves it. Each value carries the exact LaTeX it was copied from
and the pieces it cites, so it can be traced back to the source.

How the generic entry fields map onto each section kind:

==========  ==========  ============  ==========  ==========
kind        title       organization  items       lines
==========  ==========  ============  ==========  ==========
education   degree      school        -           details
experience  job title   company       -           bullets
projects    name        -             tech        bullets
skills      label       -             skills      -
custom      heading     subheading    -           lines
==========  ==========  ============  ==========  ==========
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterator
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

__all__ = ["Draft", "DraftEntry", "DraftHeader", "DraftLink", "DraftSection", "Quote", "draft_sha256", "quotes"]

MAX_QUOTE_CHARS = 5_000
MAX_ITEMS = 300

SectionKind = Literal["education", "experience", "projects", "skills", "custom"]
PieceId = Annotated[str, Field(pattern=r"^p[0-9]{1,6}$")]


class _Lenient(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Quote(_Lenient):
    """A value as written in the source, and the pieces it was copied from."""

    tex: str = Field(min_length=1, max_length=MAX_QUOTE_CHARS)
    src: tuple[PieceId, ...] = Field(default=(), max_length=50)


class DraftLink(_Lenient):
    label: Quote | None = None
    url: Quote | None = None


class DraftHeader(_Lenient):
    name: Quote | None = None
    email: Quote | None = None
    phone: Quote | None = None
    location: Quote | None = None
    links: tuple[DraftLink, ...] = Field(default=(), max_length=20)


class DraftEntry(_Lenient):
    title: Quote | None = None
    organization: Quote | None = None
    location: Quote | None = None
    dates: Quote | None = None
    url: Quote | None = None
    items: tuple[Quote, ...] = Field(default=(), max_length=MAX_ITEMS)
    lines: tuple[Quote, ...] = Field(default=(), max_length=MAX_ITEMS)


class DraftSection(_Lenient):
    kind: SectionKind
    title: Quote | None = None
    entries: tuple[DraftEntry, ...] = Field(default=(), max_length=MAX_ITEMS)


class Draft(_Lenient):
    header: DraftHeader = DraftHeader()
    sections: tuple[DraftSection, ...] = Field(default=(), max_length=50)


def _entry_quotes(prefix: str, entry: DraftEntry) -> Iterator[tuple[str, Quote]]:
    for name in ("title", "organization", "location", "dates", "url"):
        value = getattr(entry, name)
        if value is not None:
            yield f"{prefix}.{name}", value
    for name in ("items", "lines"):
        for index, value in enumerate(getattr(entry, name)):
            yield f"{prefix}.{name}.{index}", value


def quotes(draft: Draft) -> Iterator[tuple[str, Quote]]:
    """Every quote in the draft with its path ("sections.1.entries.0.lines.2"), in draft order."""
    header = draft.header
    for name in ("name", "email", "phone", "location"):
        value = getattr(header, name)
        if value is not None:
            yield f"header.{name}", value
    for index, link in enumerate(header.links):
        for name in ("label", "url"):
            value = getattr(link, name)
            if value is not None:
                yield f"header.links.{index}.{name}", value
    for s, section in enumerate(draft.sections):
        if section.title is not None:
            yield f"sections.{s}.title", section.title
        for e, entry in enumerate(section.entries):
            yield from _entry_quotes(f"sections.{s}.entries.{e}", entry)


def draft_sha256(draft: Draft) -> str:
    canonical = json.dumps(draft.model_dump(mode="json"), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()
