"""The answer bank saved as ``<home>/answers.json``, rewritten whole through a temporary file."""

from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
from collections.abc import Callable
from pathlib import Path

from pydantic import ValidationError

from app.answers.model import AnswerBank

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
            # Kept on disk as it is: the next save replaces it, so warn loudly rather than lose it quietly.
            log.warning("ignoring unreadable %s: %s", self.path.name, exc)
            return AnswerBank()

    def save(self, bank: AnswerBank) -> AnswerBank:
        text = json.dumps(bank.model_dump(mode="json"), indent=2, ensure_ascii=False) + "\n"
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
        return bank

    def change(self, edit: Callable[[AnswerBank], AnswerBank]) -> AnswerBank:
        """Load, apply ``edit`` and save, with no other save in between."""
        with self._lock:
            return self.save(edit(self.load()))
