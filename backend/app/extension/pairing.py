"""The one token that lets the browser extension in.

Web pages can't reach the API (see ``app.core.security``), and the extension is
not a page of the app, so it proves itself with a bearer token instead. The
user makes one on the Settings tab and pastes it into the extension once. Only
the token's SHA-256 is kept (``<home>/extension.json``); making a new token or
disconnecting invalidates the old one.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import secrets
import tempfile
import threading
from datetime import datetime, timezone
from pathlib import Path

__all__ = ["PAIRING_FILE", "TOKEN_PREFIX", "PairingStore"]

log = logging.getLogger(__name__)

PAIRING_FILE = "extension.json"
TOKEN_PREFIX = "tlr_"  # easy to recognise when pasted in the wrong place


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


class PairingStore:
    def __init__(self, home: Path) -> None:
        self.path = Path(home) / PAIRING_FILE
        self._lock = threading.Lock()

    def _read(self) -> dict:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        except (OSError, ValueError) as exc:
            log.warning("ignoring unreadable %s: %s", self.path.name, exc)
            return {}
        return data if isinstance(data, dict) else {}

    def status(self) -> dict:
        data = self._read()
        paired = isinstance(data.get("token_sha256"), str)
        return {"paired": paired, "paired_at": data.get("paired_at") if paired else None}

    def pair(self) -> str:
        """A new token, replacing any earlier one. It is returned once and never stored as is."""
        token = TOKEN_PREFIX + secrets.token_urlsafe(32)
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        self._write({"token_sha256": _digest(token), "paired_at": now})
        return token

    def unpair(self) -> None:
        with self._lock:
            self.path.unlink(missing_ok=True)

    def verify(self, token: str) -> bool:
        expected = self._read().get("token_sha256")
        if not isinstance(expected, str) or not token:
            return False
        return hmac.compare_digest(_digest(token), expected)

    def _write(self, data: dict) -> None:
        with self._lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            handle, name = tempfile.mkstemp(dir=self.path.parent, prefix=".tmp-", suffix=".json")
            try:
                with os.fdopen(handle, "w", encoding="utf-8") as file:
                    json.dump(data, file, indent=2)
                    file.write("\n")
                os.replace(name, self.path)
            except BaseException:
                Path(name).unlink(missing_ok=True)
                raise
