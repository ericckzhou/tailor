"""What a check reports: flags on draft values and the status of every source span."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from typing import Literal

__all__ = ["Flag", "FlagKind", "Segment", "SegmentStatus", "flag_id"]

FlagKind = Literal[
    "not_found",  # the quote is not in the pieces it cites
    "used_twice",  # the quote's only occurrences are already mapped to another value
    "formatting",  # LaTeX the profile can't hold; the value is kept as plain text
    "missing",  # a required value is absent
    "unsupported",  # a value this kind of section has no place for
    "invalid",  # the values don't make a valid profile
]
# Flags the user may accept; every other flag blocks approval until the draft is fixed.
ACCEPTABLE: frozenset[str] = frozenset({"used_twice", "formatting"})

SegmentStatus = Literal["mapped", "formatting", "repeat", "leftover", "excluded"]


def flag_id(kind: str, path: str, tex: str | None = None) -> str:
    """Stable while the value's text is unchanged, so an accepted flag lapses when the text is edited."""
    if tex is None:
        return f"{kind}:{path}"
    return f"{kind}:{path}:{hashlib.sha256(tex.encode('utf-8')).hexdigest()[:12]}"


@dataclass(frozen=True)
class Flag:
    id: str
    kind: FlagKind
    path: str
    message: str
    accepted: bool = False

    @property
    def acceptable(self) -> bool:
        return self.kind in ACCEPTABLE


@dataclass(frozen=True)
class Segment:
    """A span of the source. ``leftover`` content needs a decision: map it or exclude it."""

    start: int
    end: int
    status: SegmentStatus
    piece: str | None = None
    path: str | None = None  # the draft value a mapped span belongs to
    id: str | None = None  # set on leftover and excluded spans
    text: str = ""  # the span's visible text, for leftover and excluded spans
