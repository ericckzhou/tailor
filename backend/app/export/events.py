"""Milestones of an application: online assessments, interviews, offer deadlines and the like.

Rows live in ``application_events`` in ``<home>/tailor.db`` (see ``app.export.store``) and
point at ``applications.pk``, so they stay with an application through remove and restore.

Dates and times are the user's local wall-clock values, kept as ``YYYY-MM-DD`` and ``HH:MM``
strings and never converted to instants; an event without a time lasts all day.
"""

from __future__ import annotations

import re
import sqlite3
from datetime import date as Date
from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, StringConstraints

from app.export.archive import STATUSES, ApplicationArchive, ApplicationNotFound, ApplicationStatus
from app.export.store import connect, transaction

__all__ = ["ApplicationEvent", "ApplicationEvents", "CalendarEvent", "EventBody", "EventKind", "EventNotFound"]

EventKind = Literal["assessment", "interview", "offer_deadline", "follow_up", "other"]

_DATE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
_TIME = re.compile(r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_CONTROL_BUT_NEWLINES = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


def _calendar_date(value: str) -> str:
    """A real ``YYYY-MM-DD`` date, returned unchanged."""
    if not _DATE.match(value):
        raise ValueError("must be a date as YYYY-MM-DD")
    Date.fromisoformat(value)  # rejects 2026-13-01 and 2026-02-30
    return value


def _blank_to_none(value: object) -> object:
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


def _single_line(value: str | None) -> str | None:
    if value is not None and _CONTROL.search(value):
        raise ValueError("must be a single line of text")
    return value


def _plain_text(value: str | None) -> str | None:
    if value is not None and _CONTROL_BUT_NEWLINES.search(value):
        raise ValueError("must be plain text")
    return value


LocalDate = Annotated[str, AfterValidator(_calendar_date)]
LocalTime = Annotated[Annotated[str, StringConstraints(pattern=_TIME.pattern)] | None, BeforeValidator(_blank_to_none)]
Title = Annotated[
    Annotated[str, StringConstraints(max_length=200)] | None, BeforeValidator(_blank_to_none), AfterValidator(_single_line)
]
Notes = Annotated[
    Annotated[str, StringConstraints(max_length=4000)] | None, BeforeValidator(_blank_to_none), AfterValidator(_plain_text)
]


class EventBody(BaseModel):
    """A milestone as the user enters it; also the API request body."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    kind: EventKind
    date: LocalDate
    time: LocalTime = None  # None: all day
    title: Title = None
    notes: Notes = None


class ApplicationEvent(EventBody):
    model_config = ConfigDict(frozen=True, extra="ignore")

    id: int
    application_id: str
    created_at: str
    updated_at: str | None = None


class CalendarEvent(ApplicationEvent):
    """An event with what the calendar shows about its application."""

    company: str
    role: str
    status: ApplicationStatus


class EventNotFound(LookupError):
    pass


_SELECT = (
    "SELECT e.id, e.kind, e.on_date AS date, e.at_time AS time, e.title, e.notes, e.created_at, e.updated_at,"
    " a.id AS application_id, a.company, a.role, a.status"
    " FROM application_events e JOIN applications a ON a.pk = e.application_pk"
)
# All-day events (NULL time) sort first within a day.
_ORDER = " ORDER BY e.on_date, e.at_time IS NOT NULL, e.at_time, e.id"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class ApplicationEvents:
    def __init__(self, archive: ApplicationArchive) -> None:
        self.archive = archive

    # -- reading ---------------------------------------------------------------

    def list_for(self, application_id: str) -> list[ApplicationEvent]:
        with connect(self.archive.db_path) as conn:
            pk = self._pk(conn, application_id)
            rows = conn.execute(f"{_SELECT} WHERE e.application_pk = ?{_ORDER}", (pk,)).fetchall()
        return [ApplicationEvent.model_validate(dict(row)) for row in rows]

    def between(self, start: str, end: str) -> list[CalendarEvent]:
        """Events of listed applications dated ``start`` through ``end`` (both ``YYYY-MM-DD``, inclusive)."""
        if not self.archive.db_path.exists():
            return []
        with connect(self.archive.db_path) as conn:
            rows = conn.execute(
                f"{_SELECT} WHERE a.removed_at IS NULL AND e.on_date BETWEEN ? AND ?{_ORDER}", (start, end)
            ).fetchall()
        return [self._calendar(row) for row in rows]

    # -- writing ---------------------------------------------------------------

    def add(self, application_id: str, body: EventBody) -> ApplicationEvent:
        with self.archive._lock, connect(self.archive.db_path) as conn, transaction(conn):
            pk = self._pk(conn, application_id)
            cursor = conn.execute(
                "INSERT INTO application_events (application_pk, kind, on_date, at_time, title, notes, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                (pk, body.kind, body.date, body.time, body.title, body.notes, _now()),
            )
            return self._event(conn, cursor.lastrowid)

    def update(self, application_id: str, event_id: int, body: EventBody) -> ApplicationEvent:
        with self.archive._lock, connect(self.archive.db_path) as conn, transaction(conn):
            pk = self._pk(conn, application_id)
            cursor = conn.execute(
                "UPDATE application_events SET kind = ?, on_date = ?, at_time = ?, title = ?, notes = ?, updated_at = ?"
                " WHERE id = ? AND application_pk = ?",
                (body.kind, body.date, body.time, body.title, body.notes, _now(), event_id, pk),
            )
            if cursor.rowcount == 0:
                raise EventNotFound(event_id)
            return self._event(conn, event_id)

    def remove(self, application_id: str, event_id: int) -> None:
        with self.archive._lock, connect(self.archive.db_path) as conn, transaction(conn):
            pk = self._pk(conn, application_id)
            cursor = conn.execute("DELETE FROM application_events WHERE id = ? AND application_pk = ?", (event_id, pk))
            if cursor.rowcount == 0:
                raise EventNotFound(event_id)

    # -- helpers ---------------------------------------------------------------

    def _pk(self, conn: sqlite3.Connection, application_id: str) -> int:
        row = self.archive._live_row(conn, self.archive._checked(application_id))
        if row is None:
            raise ApplicationNotFound(application_id)
        return row["pk"]

    @staticmethod
    def _event(conn: sqlite3.Connection, event_id: int | None) -> ApplicationEvent:
        row = conn.execute(f"{_SELECT} WHERE e.id = ?", (event_id,)).fetchone()
        return ApplicationEvent.model_validate(dict(row))

    @staticmethod
    def _calendar(row: sqlite3.Row) -> CalendarEvent:
        data = dict(row)
        if data["status"] not in STATUSES:
            data["status"] = "applied"
        return CalendarEvent.model_validate(data)
