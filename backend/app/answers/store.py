"""The answer bank saved as ``<home>/answers.json``, rewritten whole through a temporary file."""

from __future__ import annotations

import json
import logging
import threading
from collections.abc import Callable
from pathlib import Path

from pydantic import ValidationError

from app.answers.model import AnswerBank
from app.core.files import atomic_write

__all__ = ["ANSWERS_FILE", "AnswerStore"]

log = logging.getLogger(__name__)

ANSWERS_FILE = "answers.json"


class AnswerStore:
    def __init__(self, home: Path) -> None:
        self.path = Path(home) / ANSWERS_FILE
        self._lock = threading.RLock()  # change() holds it across load and save

    def load(self) -> AnswerBank:
        try:
            text = self.path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return AnswerBank()
        except OSError as exc:
            log.warning("could not read %s: %s", self.path.name, exc)
            return AnswerBank()
        try:
            return AnswerBank.model_validate_json(text)
        except (ValueError, ValidationError) as exc:
            # The next save replaces the file, so keep a copy first rather than lose every answer in it.
            backup = self.path.with_name(f"{self.path.name}.unreadable")
            if not backup.exists():
                atomic_write(backup, text.encode("utf-8"))
            log.warning("ignoring unreadable %s (copy kept as %s): %s", self.path.name, backup.name, exc)
            return AnswerBank()

    def save(self, bank: AnswerBank) -> AnswerBank:
        text = json.dumps(bank.model_dump(mode="json"), indent=2, ensure_ascii=False) + "\n"
        with self._lock:
            atomic_write(self.path, text.encode("utf-8"))
        return bank

    def change(self, edit: Callable[[AnswerBank], AnswerBank]) -> AnswerBank:
        """Load, apply ``edit`` and save, with no other save in between."""
        with self._lock:
            return self.save(edit(self.load()))
