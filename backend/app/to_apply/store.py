"""The "To apply" queue: jobs the user means to apply to, kept in ``<home>/tailor.db``.

A job waits in the queue until its application is saved; it then stays, marked
applied and linked to that application, so the queue shows what came of it. Removing
a job deletes its row: nothing else points at it.
"""

from __future__ import annotations

import json
import logging
import re
import secrets
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path

from pydantic import BaseModel, ConfigDict

from app.export.store import DB_FILE, connect, transaction

__all__ = ["JobQueue", "PREP_PENDING", "QueueItem", "QueueNotFound", "AlreadyQueued", "same_link", "summarize", "within_link", "link_application"]

log = logging.getLogger(__name__)

# Jobs in these states still have prep work to do (``preparing`` when the app stopped mid-way).
PREP_PENDING = ("waiting", "preparing")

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
    prep_status: str | None = None
    prep: dict | None = None

    @property
    def applied(self) -> bool:
        return self.application_id is not None

    def summary(self) -> dict:
        """The item without its posting text and prep, for lists: the prep only as counts."""
        data = self.model_dump(exclude={"posting", "prep"})
        return {**data, "posting_chars": len(self.posting), "prep_summary": summarize(self.prep)}


def summarize(prep: dict | None) -> dict | None:
    """What a prep holds, as counts for the queue list; None when there is none."""
    if prep is None:
        return None
    checks = prep.get("letter_checks") or []
    return {
        "gaps": len(prep.get("gaps") or []),
        "letter": prep.get("letter") is not None,
        "letter_ok": all(c.get("ok") for c in checks),
        "answers": len(prep.get("answers") or []),
        "notes": list(prep.get("notes") or []),
        "error": prep.get("error") or "",
    }


def _link_key(url: str) -> str:
    return re.split(r"[?#]", url.strip(), maxsplit=1)[0].rstrip("/").lower()


def same_link(a: str | None, b: str | None) -> bool:
    """Whether two job links point at the same posting, ignoring case, a trailing slash and the query."""
    if not a or not b:
        return False
    return _link_key(a) == _link_key(b)


def within_link(page: str | None, job: str | None) -> bool:
    """Whether ``page`` is the job's link or a page under it (Lever's ``.../apply``)."""
    if not page or not job:
        return False
    page_key, job_key = _link_key(page), _link_key(job)
    return page_key == job_key or page_key.startswith(job_key + "/")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _prep(text: str | None) -> dict | None:
    if not text:
        return None
    try:
        data = json.loads(text)
    except ValueError:
        log.warning("ignoring an unreadable prep")
        return None
    return data if isinstance(data, dict) else None


def link_application(conn: sqlite3.Connection, item_id: str, application_id: str, applied_at: str | None = None) -> bool:
    """Mark the queued job applied as ``application_id``, inside the caller's transaction; False if it is gone."""
    cur = conn.execute(
        "UPDATE queue SET application_id = ?, applied_at = ?, apply_status = 'applied', apply_note = NULL WHERE id = ?",
        (application_id, applied_at or _now(), item_id),
    )
    return cur.rowcount > 0


def _item(row: sqlite3.Row) -> QueueItem:
    fields = {key: row[key] for key in QueueItem.model_fields if key != "prep"}
    return QueueItem(**fields, prep=_prep(row["prep"]))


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
            link_application(conn, item_id, application_id, applied_at)
        return current.model_copy(update={"application_id": application_id, "applied_at": applied_at})

    def set_prep(self, item_id: str, status: str, prep: dict | None, *, only_from: str | None = None) -> bool:
        """Record where the job's prep stands; ``prep`` replaces what was there (None clears it).

        With ``only_from``, nothing changes unless the job is still at that status (a newer prep was
        asked for meanwhile); returns whether it changed."""
        text = None if prep is None else json.dumps(prep, ensure_ascii=False)
        with self._lock, connect(self.db_path) as conn, transaction(conn):
            row = conn.execute("SELECT prep_status FROM queue WHERE id = ?", (item_id,)).fetchone()
            if row is None:
                raise QueueNotFound(item_id)
            if only_from is not None and row["prep_status"] != only_from:
                return False
            conn.execute("UPDATE queue SET prep_status = ?, prep = ? WHERE id = ?", (status, text, item_id))
            return True

    def pending_prep(self) -> list[str]:
        """Ids of waiting jobs whose prep was asked for and never finished, oldest first."""
        if not self.db_path.exists():
            return []
        marks = ", ".join("?" for _ in PREP_PENDING)
        with connect(self.db_path) as conn:
            rows = conn.execute(
                f"SELECT id FROM queue WHERE application_id IS NULL AND prep_status IN ({marks}) ORDER BY pk",
                PREP_PENDING,
            ).fetchall()
        return [row["id"] for row in rows]

    def find_for(self, *, application_id: str | None = None, page_url: str | None = None) -> QueueItem | None:
        """The queued job an application form belongs to: the one saved as ``application_id``, else
        the newest still waiting whose link ``page_url`` is (or is under); None when there is none."""
        items = self.list()
        if application_id:
            for item in items:
                if item.application_id == application_id:
                    return item
        if page_url:
            waiting = [i for i in items if not i.applied and within_link(page_url, i.job_url)]
            if waiting:
                return waiting[-1]
        return None

    def remove(self, item_id: str) -> None:
        self.get(item_id)
        with self._lock, connect(self.db_path) as conn, transaction(conn):
            conn.execute("DELETE FROM queue WHERE id = ?", (item_id,))
