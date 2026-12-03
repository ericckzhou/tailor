"""Preferences saved as ``<home>/preferences.json`` so they survive a restart.

A missing or unreadable file means every preference is at its default; the
file is only ever rewritten whole, through a temporary file, so a crash never
leaves half of one behind.
"""

from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, ValidationError

__all__ = ["MAX_AUTO_REJECT_DAYS", "PREFERENCES_FILE", "Preferences", "PreferencesStore"]

log = logging.getLogger(__name__)

PREFERENCES_FILE = "preferences.json"
MAX_AUTO_REJECT_DAYS = 365


class Preferences(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid", strict=True)

    # Mark an application rejected once this many days have passed since its date with no
    # status change. None leaves applications alone.
    auto_reject_days: int | None = Field(default=None, ge=1, le=MAX_AUTO_REJECT_DAYS)
    # Let the prep agent draft a cover letter for each queued job: the AI then reads its posting.
    prep_letters: bool = True
    # Let pal (the user's assistant) see the application list and suggest status changes it reads
    # in their mail, through tailor-mcp. Off until the user turns it on; a suggestion never changes
    # anything until the user accepts it.
    pal_suggestions: bool = False


class PreferencesStore:
    def __init__(self, home: Path) -> None:
        self.path = Path(home) / PREFERENCES_FILE
        self._lock = threading.Lock()

    def load(self) -> Preferences:
        try:
            text = self.path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return Preferences()
        except OSError as exc:
            log.warning("could not read %s: %s", self.path.name, exc)
            return Preferences()
        try:
            data = json.loads(text)
            return Preferences.model_validate(data if isinstance(data, dict) else {})
        except (ValueError, ValidationError) as exc:
            log.warning("ignoring unreadable %s: %s", self.path.name, exc)
            return Preferences()

    def save(self, preferences: Preferences) -> Preferences:
        text = json.dumps(preferences.model_dump(), indent=2) + "\n"
        with self._lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            handle, name = tempfile.mkstemp(dir=self.path.parent, prefix=".tmp-", suffix=".json")
            try:
                with os.fdopen(handle, "w", encoding="utf-8") as file:
                    file.write(text)
                os.replace(name, self.path)
            except BaseException:
                Path(name).unlink(missing_ok=True)
                raise
        return preferences
