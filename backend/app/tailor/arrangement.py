"""The user's own arrangement of one tailored resume, keyed by entry and bullet ids.

It overrides the relevance order and the limits for this resume only, and is
validated at the API boundary, never saved to the profile:

* ``projects``: project ids in the order the user placed them;
* ``bullets``: entry id -> bullet ids in the order the user placed them;
* ``hidden``: entries and bullets the user left out;
* ``kept``: entries and bullets the user put back, kept on the page over the
  limits (other content is dropped first to make room).

Anything the user didn't place follows what they did, by relevance.
Ids that aren't in the profile are ignored.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.models.resume import ID_PATTERN

__all__ = ["MAX_ARRANGED", "Arrangement"]

MAX_ARRANGED = 200

ItemId = Annotated[str, StringConstraints(pattern=ID_PATTERN, max_length=200)]


def _unique(ids: list[str]) -> list[str]:
    if len(set(ids)) != len(ids):
        raise ValueError("an id is listed more than once")
    return ids


Ids = Annotated[list[ItemId], Field(max_length=MAX_ARRANGED), AfterValidator(_unique)]


class Arrangement(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    projects: Ids = []
    bullets: Annotated[dict[ItemId, Ids], Field(max_length=MAX_ARRANGED)] = {}
    hidden: Ids = []
    kept: Ids = []

    @model_validator(mode="after")
    def _hidden_or_kept(self) -> "Arrangement":
        if both := set(self.hidden) & set(self.kept):
            raise ValueError(f"{sorted(both)[0]} is both left out and kept")
        return self

    def is_empty(self) -> bool:
        return not (self.projects or self.bullets or self.hidden or self.kept)

    def placed(self, entry_id: str | None) -> Sequence[str]:
        """The ids the user placed: projects for ``None``, else that entry's bullets."""
        return self.projects if entry_id is None else self.bullets.get(entry_id, ())
