"""The "To apply" queue: jobs the user means to apply to, kept in ``<home>/tailor.db``.

A job waits in the queue until its application is saved; it then stays, marked
applied and linked to that application, so the queue shows what came of it. Removing
a job deletes its row: nothing else points at it.
"""

from __future__ import annotations

import re
import secrets
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path

from pydantic import BaseModel, ConfigDict

from app.export.store import DB_FILE, connect, transaction

__all__ = ["JobQueue", "QueueItem", "QueueNotFound", "AlreadyQueued", "same_link"]

_ID = re.compile(r"^q_[A-Za-z0-9_-]{8,40}$")


class QueueNotFound(LookupError):
    """No queued job has that id."""


class AlreadyQueued(ValueError):
    """A job with the same link is already waiting in the queue."""

    def __init__(self, item: "QueueItem") -> None:
        super().__init__(f"{item.company or 'This job'} is already in your queue")
        self.item = item


class QueueItem(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str
    added_at: str
    company: str | None
    role: str | None
    job_url: str | None
    posting: str
    application_id: str | None = None
    applied_at: str | None = None

    @property
    def applied(self) -> bool:
        return self.application_id is not None

    def summary(self) -> dict:
        """The item without its posting text, for lists."""
        data = self.model_dump(exclude={"posting"})
        return {**data, "posting_chars": len(self.posting)}


def same_link(a: str | None, b: str | None) -> bool:
    """Whether two job links point at the same posting, ignoring case, a trailing slash and the query."""
    if not a or not b:
        return False

    def key(url: str) -> str:
        return re.split(r"[?#]", url.strip(), maxsplit=1)[0].rstrip("/").lower()

    return key(a) == key(b)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _item(row: sqlite3.Row) -> QueueItem:
    return QueueItem(**{key: row[key] for key in QueueItem.model_fields})


class JobQueue:
    def __init__(self, home: Path) -> None:
        self.db_path = Path(home) / DB_FILE
        self._lock = threading.Lock()

    def list(self) -> list[QueueItem]:
        """Waiting jobs oldest first, then applied ones newest first."""
        if not self.db_path.exists():
            return []
        with connect(self.db_path) as conn:
            rows = conn.execute("SELECT * FROM queue ORDER BY pk").fetchall()
        items = [_item(row) for row in rows]
        waiting = [i for i in items if not i.applied]
        applied = sorted((i for i in items if i.applied), key=lambda i: i.applied_at or "", reverse=True)
        return waiting + applied

    def get(self, item_id: str) -> QueueItem:
        if not _ID.match(item_id) or not self.db_path.exists():
            raise QueueNotFound(item_id)
        with connect(self.db_path) as conn:
            row = conn.execute("SELECT * FROM queue WHERE id = ?", (item_id,)).fetchone()
        if row is None:
            raise QueueNotFound(item_id)
        return _item(row)

    def add(self, *, posting: str, company: str | None, role: str | None, job_url: str | None) -> QueueItem:
        """Queue a job. Raises AlreadyQueued when one with the same link is still waiting."""
        item = QueueItem(
            id=f"q_{secrets.token_urlsafe(9)}", added_at=_now(),
            company=company, role=role, job_url=job_url, posting=posting,
        )  # fmt: skip
        with self._lock, connect(self.db_path) as conn, transaction(conn):
            if job_url:
                for row in conn.execute("SELECT * FROM queue WHERE application_id IS NULL AND job_url IS NOT NULL"):
                    if same_link(row["job_url"], job_url):
                        raise AlreadyQueued(_item(row))
            conn.execute(
                "INSERT INTO queue (id, added_at, company, role, job_url, posting) VALUES (?, ?, ?, ?, ?, ?)",
                (item.id, item.added_at, company, role, job_url, posting),
            )
        return item

    def update(self, item_id: str, changes: dict) -> QueueItem:
        """Change the company, role, link or posting; keys absent from ``changes`` stay as they are."""
        allowed = {k: v for k, v in changes.items() if k in ("company", "role", "job_url", "posting")}
        current = self.get(item_id)
        if not allowed:
            return current
        sets = ", ".join(f"{key} = ?" for key in allowed)
        with self._lock, connect(self.db_path) as conn, transaction(conn):
            cur = conn.execute(f"UPDATE queue SET {sets} WHERE id = ?", (*allowed.values(), item_id))
            if cur.rowcount == 0:
                raise QueueNotFound(item_id)
        return current.model_copy(update=allowed)

    def mark_applied(self, item_id: str, application_id: str) -> QueueItem:
        current = self.get(item_id)
        applied_at = _now()
        with self._lock, connect(self.db_path) as conn, transaction(conn):
            conn.execute(
                "UPDATE queue SET application_id = ?, applied_at = ? WHERE id = ?",
                (application_id, applied_at, item_id),
            )
        return current.model_copy(update={"application_id": application_id, "applied_at": applied_at})

    def remove(self, item_id: str) -> None:
        self.get(item_id)
        with self._lock, connect(self.db_path) as conn, transaction(conn):
            conn.execute("DELETE FROM queue WHERE id = ?", (item_id,))
