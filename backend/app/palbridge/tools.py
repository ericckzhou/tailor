"""The two things pal may do in Tailor: read the application list, and suggest a status change.

pal runs ``tailor-mcp`` as its own child process, so this code runs beside the Tailor app, not
inside it. It goes through the same stores as the app (``ApplicationArchive``,
``StatusSuggestions``) and never writes SQL of its own; SQLite's WAL mode lets both processes
use ``tailor.db`` at once.

Both tools check the Settings switch (``Preferences.pal_suggestions``) on every call, so turning
it off in Tailor takes effect at once, without touching pal. pal sees only what it needs to match
an email to an application: no resume, posting, answers or files.
"""

from __future__ import annotations

import re
from datetime import date as Date
from pathlib import Path

from pydantic import ValidationError

from app.export.archive import ApplicationArchive, ApplicationNotFound
from app.preferences.store import PreferencesStore
from app.suggestions.store import StatusSuggestions, SuggestionBody

__all__ = ["PalBridge", "PalOff"]

_DATE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
_LISTED = ("id", "company", "role", "date", "status", "job_url")


class PalOff(PermissionError):
    """The user hasn't let pal in (Tailor's Settings tab)."""


class PalBridge:
    def __init__(self, home: Path) -> None:
        self.home = Path(home)
        self.archive = ApplicationArchive(self.home)
        self.preferences = PreferencesStore(self.home)

    def _check_on(self) -> None:
        if not self.preferences.load().pal_suggestions:
            raise PalOff("Tailor isn't letting pal in: turn on \"Let pal suggest statuses\" on Tailor's Settings tab")

    def list_applications(self, since: str | None = None) -> dict:
        """Applications not deleted, newest first; ``since`` (YYYY-MM-DD) leaves out older ones."""
        self._check_on()
        if since is not None:
            if not _DATE.match(since):
                raise ValueError("since must be a date as YYYY-MM-DD")
            Date.fromisoformat(since)
        records = self.archive.list()
        return {
            "applications": [
                {key: getattr(record, key) for key in _LISTED}
                for record in records
                if since is None or record.date >= since
            ]
        }

    def suggest_status(
        self,
        application_id: str,
        status: str,
        reason: str,
        message_id: str,
        email_date: str,
        event_date: str | None = None,
        event_time: str | None = None,
    ) -> dict:
        """Keep a suggestion for the user to accept or dismiss; the application itself doesn't change."""
        self._check_on()
        try:
            body = SuggestionBody(
                status=status,
                reason=reason,
                message_id=message_id,
                email_date=email_date,
                event_date=event_date,
                event_time=event_time,
            )
        except ValidationError as exc:
            problems = "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors())
            raise ValueError(problems) from None
        try:
            outcome, _ = StatusSuggestions(self.archive).add(application_id, body)
        except ApplicationNotFound:
            raise LookupError(f"no application {application_id!r}; call list_applications for the ids") from None
        return {"outcome": outcome}
