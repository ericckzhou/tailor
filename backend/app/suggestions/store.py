"""Status changes pal proposes from the user's mail, kept until the user accepts or dismisses them.

Rows live in ``status_suggestions`` in ``<home>/tailor.db`` (see ``app.export.store``) and point
at ``applications.pk``, so a suggestion follows its application through remove and restore.

An email may also give a day (and time) for the step: the interview, or the deadline of an
assessment or offer. Accepting the suggestion then adds it as a milestone too, unless the
application already has one of that kind on that day.

A suggestion never changes an application by itself: anyone can send an email that reads like
"next steps", so only the user's Accept moves the status. Only forward moves are kept (see
``moves_forward``); one that the user's own change has since overtaken is hidden, and refused
if accepted. Nothing of the email is stored but Gmail's message id, its date, and pal's
one-line reason, which is shown as plain text.
"""

from __future__ import annotations

import re
import sqlite3
from datetime import date as Date
from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, StringConstraints, model_validator

from app.export.archive import ApplicationArchive, ApplicationNotFound, ApplicationRecord, ApplicationStatus
from app.export.events import ApplicationEvents, EventBody, EventKind, LocalTime
from app.export.store import connect, transaction

__all__ = [
    "AddOutcome",
    "StatusSuggestion",
    "StatusSuggestions",
    "SuggestedStatus",
    "SuggestionBody",
    "SuggestionNotFound",
    "SuggestionStale",
    "gmail_link",
    "moves_forward",
]

# What pal may suggest. "applied" is only confirmed, never set back to; withdrawing is the user's call.
SuggestedStatus = Literal["assessment", "interviewing", "offer", "rejected"]
AddOutcome = Literal["created", "duplicate", "not_forward"]

GMAIL_LINK = "https://mail.google.com/mail/u/0/#all/{}"
MAX_REASON = 300

# The milestone a dated suggestion becomes when accepted. A rejection has no date to keep.
MILESTONE: dict[str, EventKind] = {"assessment": "assessment", "interviewing": "interview", "offer": "offer_deadline"}

_STAGE = {"applied": 0, "assessment": 1, "interviewing": 2, "offer": 3}
_CLOSED = frozenset({"rejected", "withdrawn"})
_DATE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


def moves_forward(current: str, new: str) -> bool:
    """Whether ``new`` is further along than ``current``: never backwards, never out of a closed application."""
    if current in _CLOSED or current == new:
        return False
    if new == "rejected":
        return True
    return new in _STAGE and current in _STAGE and _STAGE[new] > _STAGE[current]


def gmail_link(message_id: str) -> str:
    return GMAIL_LINK.format(message_id)


def _calendar_date(value: str) -> str:
    if not _DATE.match(value):
        raise ValueError("must be a date as YYYY-MM-DD")
    Date.fromisoformat(value)
    return value


def _single_line(value: str) -> str:
    if _CONTROL.search(value):
        raise ValueError("must be a single line of text")
    return value


class SuggestionBody(BaseModel):
    """What pal sends: the status it read in an email, why, and which email."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    status: SuggestedStatus
    reason: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_REASON), AfterValidator(_single_line)
    ]
    message_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{6,64}$")]
    email_date: Annotated[str, AfterValidator(_calendar_date)]
    # The day the email gives for the step (local YYYY-MM-DD) and its time (HH:MM, None: all day).
    event_date: Annotated[str, AfterValidator(_calendar_date)] | None = None
    event_time: LocalTime = None

    @model_validator(mode="after")
    def _date_fits(self) -> SuggestionBody:
        if self.event_time is not None and self.event_date is None:
            raise ValueError("event_time needs event_date")
        if self.event_date is not None and self.status not in MILESTONE:
            raise ValueError(f"event_date only goes with {', '.join(MILESTONE)}")
        return self


class StatusSuggestion(BaseModel):
    """A pending suggestion as the Applications tab shows it."""

    model_config = ConfigDict(frozen=True)

    id: int
    application_id: str
    company: str
    role: str
    current_status: ApplicationStatus
    status: SuggestedStatus
    reason: str
    email_date: str
    event_date: str | None = None
    event_time: str | None = None
    gmail_url: str
    created_at: str


class SuggestionNotFound(LookupError):
    """No pending suggestion has that id."""


class SuggestionStale(ValueError):
    """The application has moved on since; the suggestion was dismissed instead."""


_SELECT = (
    "SELECT s.id, s.status, s.reason, s.message_id, s.email_date, s.event_date, s.event_time, s.created_at,"
    " a.id AS application_id, a.company, a.role, a.status AS current_status"
    " FROM status_suggestions s JOIN applications a ON a.pk = s.application_pk"
    " WHERE s.state = 'pending' AND a.removed_at IS NULL"
)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _suggestion(row: sqlite3.Row) -> StatusSuggestion:
    data = dict(row)
    data["gmail_url"] = gmail_link(data.pop("message_id"))
    return StatusSuggestion.model_validate(data)


class StatusSuggestions:
    def __init__(self, archive: ApplicationArchive) -> None:
        self.archive = archive

    def pending(self) -> list[StatusSuggestion]:
        """Suggestions still waiting, newest email first, for applications they would still move forward."""
        if not self.archive.db_path.exists():
            return []
        with connect(self.archive.db_path) as conn:
            rows = conn.execute(f"{_SELECT} ORDER BY s.email_date DESC, s.id DESC").fetchall()
        return [_suggestion(row) for row in rows if moves_forward(row["current_status"], row["status"])]

    def add(self, application_id: str, body: SuggestionBody) -> tuple[AddOutcome, StatusSuggestion | None]:
        """Keep ``body`` for ``application_id`` unless that email was already suggested or it isn't a step forward."""
        with connect(self.archive.db_path) as conn, transaction(conn):
            row = self.archive._live_row(conn, self.archive._checked(application_id))
            if row is None:
                raise ApplicationNotFound(application_id)
            if not moves_forward(row["status"], body.status):
                return "not_forward", None
            cursor = conn.execute(
                "INSERT INTO status_suggestions"
                " (application_pk, status, reason, message_id, email_date, event_date, event_time, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (application_pk, message_id) DO NOTHING",
                (
                    row["pk"],
                    body.status,
                    body.reason,
                    body.message_id,
                    body.email_date,
                    body.event_date,
                    body.event_time,
                    _now(),
                ),
            )
            if cursor.rowcount == 0:
                return "duplicate", None
            made = conn.execute(f"{_SELECT} AND s.id = ?", (cursor.lastrowid,)).fetchone()
        return "created", _suggestion(made)

    def accept(self, suggestion_id: int) -> ApplicationRecord:
        """Set the application to the suggested status, and add the email's date as a milestone.

        Raises SuggestionStale if the application has moved on since.
        """
        found = self._pending(suggestion_id)
        if not moves_forward(found.current_status, found.status):
            self._decide(suggestion_id, "dismissed")
            raise SuggestionStale(f"{found.company} is already {found.current_status}")
        record = self.archive.set_status(found.application_id, found.status)
        self._decide(suggestion_id, "accepted")
        self._add_milestone(found)
        return record

    def _add_milestone(self, found: StatusSuggestion) -> None:
        kind = MILESTONE.get(found.status)
        if found.event_date is None or kind is None:
            return
        events = ApplicationEvents(self.archive)
        if any(e.kind == kind and e.date == found.event_date for e in events.list_for(found.application_id)):
            return  # the user already has it, maybe with their own title or time
        notes = f"From an email of {found.email_date} that pal read: {found.reason}"
        events.add(
            found.application_id, EventBody(kind=kind, date=found.event_date, time=found.event_time, notes=notes)
        )

    def dismiss(self, suggestion_id: int) -> None:
        self._pending(suggestion_id)
        self._decide(suggestion_id, "dismissed")

    def _pending(self, suggestion_id: int) -> StatusSuggestion:
        if not self.archive.db_path.exists():
            raise SuggestionNotFound(suggestion_id)
        with connect(self.archive.db_path) as conn:
            row = conn.execute(f"{_SELECT} AND s.id = ?", (suggestion_id,)).fetchone()
        if row is None:
            raise SuggestionNotFound(suggestion_id)
        return _suggestion(row)

    def _decide(self, suggestion_id: int, state: str) -> None:
        with connect(self.archive.db_path) as conn, transaction(conn):
            conn.execute(
                "UPDATE status_suggestions SET state = ?, decided_at = ? WHERE id = ? AND state = 'pending'",
                (state, _now(), suggestion_id),
            )
