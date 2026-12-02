"""Postings the extension captured from the page the user is on, waiting for the Tailor tab.

The extension sends the posting here, then opens ``#tailor/capture/<id>``; the
Tailor tab reads it once by id. Held in memory only: a restart forgets them,
and only the newest few are kept.
"""

from __future__ import annotations

import secrets
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass

__all__ = ["CAPTURE_TTL_SECONDS", "Capture", "CaptureBox"]

MAX_CAPTURES = 20
CAPTURE_TTL_SECONDS = 24 * 60 * 60


@dataclass(frozen=True)
class Capture:
    url: str | None
    title: str
    company: str
    text: str


class CaptureBox:
    def __init__(self, *, clock=time.monotonic) -> None:
        self._items: OrderedDict[str, tuple[float, Capture]] = OrderedDict()
        self._lock = threading.Lock()
        self._clock = clock

    def add(self, capture: Capture) -> str:
        key = secrets.token_urlsafe(12)
        with self._lock:
            self._drop_old()
            self._items[key] = (self._clock(), capture)
            while len(self._items) > MAX_CAPTURES:
                self._items.popitem(last=False)
        return key

    def get(self, key: str) -> Capture | None:
        with self._lock:
            self._drop_old()
            found = self._items.get(key)
        return found[1] if found else None

    def _drop_old(self) -> None:
        cutoff = self._clock() - CAPTURE_TTL_SECONDS
        for key in [k for k, (at, _) in self._items.items() if at < cutoff]:
            del self._items[key]
