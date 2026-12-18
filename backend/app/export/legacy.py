"""One-time import of applications archived as folders of files, before ``tailor.db``.

Each ``applications/<id>/`` folder with an ``application.json`` becomes a row,
and each one under ``applications/.trash/`` becomes a removed row. Everything is
inserted in one transaction. Afterwards the other files move to
``<home>/applications.imported/`` as a backup, so the next start finds nothing
left to import, and the PDF moves out of its folder to ``applications/<id>.pdf``.
A folder whose row is already there (an import that stopped before the files
were moved) is not imported twice.

Folders whose ``application.json`` cannot be read are left untouched.
"""

from __future__ import annotations

import json
import logging
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import TYPE_CHECKING, Any

from pydantic import ValidationError

from app.export.archive import STATUSES, TRASH_DIR, ApplicationRecord, insert_row
from app.export.store import COLUMNS, connect, transaction

if TYPE_CHECKING:
    from app.export.archive import ApplicationArchive

__all__ = ["BACKUP_DIR", "import_folders"]

log = logging.getLogger(__name__)

BACKUP_DIR = "applications.imported"
META_FILE = "application.json"
_EDIT_FILES = {"rewordings": "rewordings.json", "skills": "skills.json", "terms": "terms.json"}
_TRASH_NAME = re.compile(r"^(?P<id>.+)_(?P<stamp>\d{8}T\d{6}Z)(?:-\d+)?$")


def _read_text(path: Path) -> str | None:
    try:
        return path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as exc:
        log.warning("ignoring unreadable %s: %s", path, exc)
        return None


def _read_json(path: Path) -> dict | None:
    text = _read_text(path)
    if text is None:
        return None
    try:
        data = json.loads(text)
    except ValueError as exc:
        log.warning("ignoring unreadable %s: %s", path, exc)
        return None
    return data if isinstance(data, dict) else None


def _coverage(meta: dict, report: dict | None) -> float | None:
    """The saved score; records from before it was saved take it from their tailoring report."""
    for value in (meta.get("coverage"), (report or {}).get("coverage")):
        if isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value <= 1:
            return float(value)
    return None


def _status(folder: Path) -> tuple[str, str | None]:
    saved = _read_json(folder / "status.json") or {}
    if saved.get("status") not in STATUSES:
        return "applied", None
    updated = saved.get("updated_at")
    return saved["status"], updated if isinstance(updated, str) else None


def _edits(folder: Path, report: dict | None) -> dict[str, Any]:
    """Edits recorded under the report's ``edits``, plus those from the older separate files."""
    edits = dict((report or {}).pop("edits", None) or {})
    for kind, filename in _EDIT_FILES.items():
        saved = _read_json(folder / filename)
        if saved and kind not in edits:
            edits[kind] = saved
    return edits


def _row(folder: Path, application_id: str) -> dict[str, Any] | None:
    meta = _read_json(folder / META_FILE)
    if meta is None:
        log.warning("not importing %s: no readable %s", folder, META_FILE)
        return None
    try:
        record = ApplicationRecord.model_validate({**meta, "id": application_id})
    except ValidationError as exc:
        log.warning("not importing %s: invalid %s (%s)", folder, META_FILE, exc)
        return None
    report = _read_json(folder / "tailoring.json")
    edits = _edits(folder, report)
    status, status_updated = _status(folder)
    return {
        **record.model_dump(include=set(COLUMNS)),
        "tailored": int(record.tailored),
        "coverage": _coverage(meta, report),
        "status": status,
        "status_updated": status_updated,
        "posting": _read_text(folder / "posting.txt"),
        "report": None if report is None else json.dumps(report, ensure_ascii=False),
        "edits": json.dumps(edits, ensure_ascii=False) if edits else None,
        "tex": _read_text(folder / "resume.tex"),
        "resume_yml": _read_text(folder / "resume.yml"),
    }


def _candidates(root: Path) -> list[tuple[Path, dict[str, Any]]]:
    """``(folder, row fields)`` for each archived folder that can be imported."""
    found: list[tuple[Path, dict[str, Any]]] = []
    for folder in sorted(root.iterdir()):
        if folder.is_dir() and not folder.name.startswith(".") and (folder / META_FILE).exists():
            if (row := _row(folder, folder.name)) is not None:
                found.append((folder, row))
    trash = root / TRASH_DIR
    if trash.is_dir():
        for folder in sorted(trash.iterdir()):
            match = _TRASH_NAME.match(folder.name)
            if not (folder.is_dir() and match and (folder / META_FILE).exists()):
                continue
            if (row := _row(folder, match["id"])) is not None:
                removed = datetime.strptime(match["stamp"], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
                found.append((folder, {**row, "removed_at": removed.isoformat(), "trash_name": folder.name}))
    return found


def _already_imported(conn, row: dict[str, Any]) -> bool:
    if row.get("trash_name"):
        query, args = "SELECT 1 FROM applications WHERE trash_name = ?", (row["trash_name"],)
    else:
        query, args = "SELECT 1 FROM applications WHERE id = ? AND removed_at IS NULL", (row["id"],)
    return conn.execute(query, args).fetchone() is not None


def _back_up(folder: Path, backup: Path, keep: str) -> None:
    """Move every file but the PDF ``keep`` from ``folder`` into ``backup``."""
    backup.mkdir(parents=True, exist_ok=True)
    for path in folder.iterdir():
        if path.is_file() and path.name != keep:
            os.replace(path, backup / path.name)


def _lone_pdf(folder: Path) -> Path | None:
    """The folder's only entry, if that is a PDF."""
    entries = list(folder.iterdir())
    if len(entries) == 1 and entries[0].is_file() and entries[0].suffix.lower() == ".pdf":
        return entries[0]
    return None


def flatten_folders(archive: ApplicationArchive) -> int:
    """Turn ``applications/<id>/<Name>.pdf`` into ``applications/<id>.pdf``; the same under ``.trash``.

    Only folders that hold nothing but one PDF are flattened, so anything else is left as found.
    Returns how many PDFs were moved.
    """
    moved = 0
    trash = archive.root / TRASH_DIR
    with archive._lock:
        for parent in (archive.root, trash):
            if not parent.is_dir():
                continue
            for folder in sorted(parent.iterdir()):
                if not folder.is_dir() or folder.name.startswith("."):
                    continue
                pdf, target = _lone_pdf(folder), parent / f"{folder.name}.pdf"
                if pdf is None or target.exists():
                    continue
                try:
                    if parent == trash:
                        with connect(archive.db_path) as conn, transaction(conn):
                            conn.execute(
                                "UPDATE applications SET trash_name = ? WHERE trash_name = ?", (target.name, folder.name)
                            )
                            os.replace(pdf, target)
                    else:
                        os.replace(pdf, target)
                    folder.rmdir()
                    moved += 1
                except OSError as exc:
                    log.warning("could not move %s to %s: %s", pdf, target, exc)
    if moved:
        log.info("moved %d PDF(s) out of their folders to applications/<id>.pdf", moved)
    return moved


def import_folders(archive: ApplicationArchive) -> int:
    """Import every archived folder into the database; returns how many rows were added.

    Then each PDF left alone in its folder is moved to ``applications/<id>.pdf``.
    """
    found = _candidates(archive.root)
    added = _import(archive, found) if found else 0
    flatten_folders(archive)
    return added


def _import(archive: ApplicationArchive, found: list[tuple[Path, dict[str, Any]]]) -> int:
    added = 0
    with archive._lock, connect(archive.db_path) as conn:
        with transaction(conn):
            for _, row in found:
                if not _already_imported(conn, row):
                    insert_row(conn, row)
                    added += 1
        backup_root = archive.home / BACKUP_DIR
        for folder, row in found:
            backup = backup_root / TRASH_DIR / folder.name if row.get("trash_name") else backup_root / folder.name
            try:
                _back_up(folder, backup, keep=row["pdf_filename"])
            except OSError as exc:  # imported already; the files are only a backup
                log.warning("could not move the old files of %s to %s: %s", folder, backup, exc)
    log.info("imported %d archived application(s) into the database", added)
    return added
