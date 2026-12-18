"""Durable, local application staging and manual-submission accounting."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import sqlite3
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

from app.export.archive import BROWSER_CONFIRMATION_PREFIX, ApplicationArchive, PreparedArchive, _now, _pages_or_none, insert_row, write_file
from app.export.identity import job_key
from app.export.naming import application_dir_name
from app.export.store import connect, transaction

log = logging.getLogger(__name__)
MAX_PDF_SIZE = 20 * 1024 * 1024
# States whose staged documents the extension may attach to an application form.
ATTACHABLE = ("staged", "awaiting_confirmation")


class AttemptNotFound(LookupError):
    pass


class AttemptConflict(ValueError):
    pass


class ArtifactConflict(AttemptConflict):
    pass


@contextmanager
def conn_snapshot(conn: sqlite3.Connection):
    """A consistent read of several tables; nothing in it is ever committed."""
    conn.execute("BEGIN")
    try:
        yield
    finally:
        conn.execute("ROLLBACK")


def _json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def _sha(value: str | bytes) -> str:
    return hashlib.sha256(value.encode("utf-8") if isinstance(value, str) else value).hexdigest()


def _pdf_info(pdf: bytes, tex: str, filename: str, pages: int | None) -> dict:
    if not pdf.startswith(b"%PDF-") or len(pdf) > MAX_PDF_SIZE:
        raise ArtifactConflict("invalid PDF signature or staged PDF exceeds 20 MiB")
    return {"filename": filename, "bytes": len(pdf), "pages": pages, "sha256": _sha(pdf), "tex_sha256": _sha(tex)}


def _queue_snapshot(conn: sqlite3.Connection, queue_id: str) -> tuple[sqlite3.Row, str]:
    row = conn.execute("SELECT * FROM queue WHERE id = ?", (queue_id,)).fetchone()
    if row is None:
        raise AttemptNotFound("queue item does not exist")
    if row["application_id"] is not None:
        raise AttemptConflict("this queue item is already linked to a historical or confirmed application")
    fields = ("id", "company", "role", "job_url", "posting", "prep_status", "prep")
    return row, _sha(_json([row[field] for field in fields]))


def live_attempt(conn: sqlite3.Connection, key: str | None, queue_id: str | None) -> str | None:
    """The id of an attempt that still holds this job or queue item (any state but cancelled/not_submitted)."""
    row = conn.execute(
        "SELECT id FROM application_attempts WHERE (job_key = ? OR queue_id = ?) "
        "AND state NOT IN ('cancelled', 'not_submitted')", (key, queue_id),
    ).fetchone()
    return row["id"] if row else None


def _manual_key(company: str | None, role: str | None) -> str | None:
    try:
        return job_key(None, company or "", role or "")
    except ValueError:
        return None  # names with no letters or digits match nothing


def _same_job(row: sqlite3.Row, key: str | None, company: str, role: str) -> bool:
    """Whether the archive ``row`` is the job ``key`` names: by its link or tracking link, or, when
    either side has no link, by company and role."""
    try:
        keys = {job_key(row["job_url"], row["company"], row["role"])}
        if row["tracking_url"]:
            keys.add(job_key(row["tracking_url"], row["company"], row["role"]))
    except ValueError:
        keys = set()
    if key is not None and key in keys:
        return True
    if row["job_url"] and key is not None and not key.startswith("manual:"):
        return False
    names = _manual_key(company, role)
    return names is not None and names == _manual_key(row["company"], row["role"])


def _historical_conflict(conn: sqlite3.Connection, key: str, company: str, role: str) -> None:
    # Removed legacy records still represent prior applications. No assumed confirmation is created.
    for row in conn.execute(
        "SELECT a.job_url, a.tracking_url, a.company, a.role FROM applications a "
        "WHERE NOT EXISTS (SELECT 1 FROM application_attempts t WHERE t.application_pk = a.pk)"
    ):
        if _same_job(row, key, company, role):
            raise AttemptConflict("possible duplicate of a historical application; review existing records")


def recorded_application(conn: sqlite3.Connection, key: str | None, company: str, role: str,
                         *, besides: str | None = None) -> str | None:
    """The id of a listed (not removed) application for the same job, other than ``besides``; None if none.

    Unlike staging, a removed record doesn't count: deleting a wrong record and recording it
    again is how it is corrected."""
    for row in conn.execute(
        "SELECT id, job_url, tracking_url, company, role FROM applications "
        "WHERE removed_at IS NULL AND id IS NOT ? ORDER BY pk", (besides,),
    ):
        if _same_job(row, key, company, role):
            return row["id"]
    return None


@dataclass(frozen=True)
class Generation:
    manifest: dict
    digest: str
    frozen: dict
    resume: bytes
    letter: bytes | None

    def artifacts(self):
        yield "resume", self.resume, self.manifest["resume"]
        if self.letter is not None:
            yield "letter", self.letter, self.manifest["letter"]


def _generation(conn: sqlite3.Connection, attempt: sqlite3.Row, number: int | None = None) -> Generation:
    number = attempt["generation"] if number is None else number
    row = conn.execute(
        "SELECT * FROM application_generations WHERE attempt_id = ? AND number = ?", (attempt["id"], number)
    ).fetchone()
    if row is None:
        if number != attempt["generation"]:
            raise AttemptNotFound("generation does not exist")
        if attempt["state"] in {"cancelled", "not_submitted"}:
            raise AttemptNotFound("this abandoned attempt's documents were purged")
        raise ArtifactConflict("current staged generation is missing")
    try:
        manifest = json.loads(row["manifest"])
        frozen = json.loads(row["frozen"])
        if (
            _sha(row["manifest"]) != row["manifest_sha256"] or manifest["frozen_sha256"] != _sha(row["frozen"])
            or (manifest["attempt_id"], manifest["generation"], manifest["job_key"]) != (attempt["id"], number, attempt["job_key"])
        ):
            raise ArtifactConflict("staged manifest or frozen inputs failed verification")
        archive = frozen["archive"]
        resume = row["resume_pdf"]
        letter = row["letter_pdf"]
        if manifest["resume"] != _pdf_info(resume, archive["tex"], archive["pdf_filename"], archive["pages"]):
            raise ArtifactConflict("staged resume failed verification")
        if archive["pdf_sha256"] != manifest["resume"]["sha256"]:
            raise ArtifactConflict("staged resume metadata failed verification")
        if letter is None:
            if any(value is not None for value in (manifest["letter"], frozen["letter_tex"], archive["letter_filename"])):
                raise ArtifactConflict("staged cover letter is missing")
        elif manifest["letter"] != _pdf_info(letter, frozen["letter_tex"], archive["letter_filename"], manifest["letter"]["pages"]):
            raise ArtifactConflict("staged cover letter failed verification")
        return Generation(manifest, row["manifest_sha256"], frozen, resume, letter)
    except (KeyError, TypeError, json.JSONDecodeError) as exc:
        raise ArtifactConflict("staged metadata is unreadable") from exc


def _attempt(conn: sqlite3.Connection, attempt_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM application_attempts WHERE id = ?", (attempt_id,)).fetchone()
    if row is None:
        raise AttemptNotFound("application attempt does not exist")
    return row


def _summary(conn: sqlite3.Connection, attempt: sqlite3.Row) -> dict:
    result = {key: attempt[key] for key in (
        "id", "state", "queue_id", "generation", "created_at", "approved_at", "confirmed_at", "resolved_at"
    )}
    manifest = conn.execute(
        "SELECT manifest, manifest_sha256 FROM application_generations WHERE attempt_id = ? AND number = ?",
        (attempt["id"], attempt["generation"]),
    ).fetchone()
    if manifest is None and attempt["state"] in {"cancelled", "not_submitted"}:
        return {**result, "purged": True}
    if manifest is None or _sha(manifest["manifest"]) != manifest["manifest_sha256"]:
        return {**result, "artifact_error": "staged manifest missing or corrupt"}
    data = json.loads(manifest["manifest"])
    # Expose review metadata, not the frozen profile, posting, or rendering inputs.
    return {**result, "manifest": {k: data[k] for k in ("company", "role", "job_url", "date", "resume", "letter")},
            "manifest_sha256": manifest["manifest_sha256"],
            "application_id": attempt["archive_id"] if attempt["state"] == "applied" else None}


def _bind(attempt: sqlite3.Row, generation: int, digest: str) -> None:
    if (attempt["generation"], attempt["review_digest"], attempt["approved_generation"]) != (generation, digest, generation):
        raise AttemptConflict("confirmation must match the approved attempt and generation")


def _confirm(conn: sqlite3.Connection, attempt: sqlite3.Row, number: int, digest: str, note: str | None) -> None:
    _bind(attempt, number, digest)
    if attempt["state"] in {"awaiting_confirmation", "submission_unknown"}:
        conn.execute("UPDATE application_attempts SET state = 'confirmed_pending_archive', confirmed_at = ?, "
                     "confirmation_note = ? WHERE id = ?", (_now(), note, attempt["id"]))
    elif attempt["state"] not in {"confirmed_pending_archive", "applied"}:
        raise AttemptConflict("only the approved, unresolved attempt can be confirmed")


def _verify_file(path: Path, size: int, digest: str) -> None:
    if path.is_symlink() or not path.is_file() or path.stat().st_size != size:
        raise ArtifactConflict("archive file is missing or invalid; archive repair required")
    with path.open("rb") as handle:
        data = handle.read(size + 1)
    if len(data) != size or _sha(data) != digest:
        raise ArtifactConflict("archive file digest mismatch; archive repair required")


def _publish(path: Path, pdf: bytes, info: dict) -> None:
    """Publish atomically with no replacement. After a crash, reuse only exact bytes."""
    if not os.path.lexists(path):
        # Same directory/volume. Hard-linking an fsynced file publishes its complete bytes
        # without overwriting an existing record. Unsupported filesystems fail closed.
        temp = path.with_name(f".{path.name}.{uuid4().hex}.phase2-tmp")
        try:
            with temp.open("xb"):
                pass
            write_file(temp, pdf)
            try:
                os.link(temp, path)
            except FileExistsError:
                pass
        finally:
            temp.unlink(missing_ok=True)
    _verify_file(path, info["bytes"], info["sha256"])


def _sync_directory(path: Path) -> None:
    if os.name == "nt":
        return  # retained SQLite generation is also the recovery source on Windows
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


class ApplicationAttempts:
    def __init__(self, archive: ApplicationArchive) -> None:
        self.archive = archive
        self.db = archive.db_path

    def queue_snapshot(self, queue_id: str) -> tuple[sqlite3.Row, str]:
        with connect(self.db) as conn:
            return _queue_snapshot(conn, queue_id)

    def stage(self, draft: PreparedArchive, inputs: dict, *, queue_id: str | None, queue_revision: str | None,
              profile_revision: str, attempt_id: str | None = None, previous_generation: int | None = None) -> dict:
        record = draft.record
        key = job_key(record.job_url, record.company, record.role)
        with connect(self.db) as conn, transaction(conn):
            if queue_id is not None and _queue_snapshot(conn, queue_id)[1] != queue_revision:
                raise AttemptConflict("queue changed while staging; review the latest posting")
            _historical_conflict(conn, key, record.company, record.role)
            if attempt_id is None:
                attempt_id = f"a_{uuid4().hex}"
                number = 1
                duplicate = conn.execute(
                    "SELECT id FROM application_attempts WHERE (job_key = ? OR queue_id = ?) "
                    "AND state NOT IN ('cancelled', 'not_submitted')", (key, queue_id),
                ).fetchone()
                if duplicate is not None:
                    raise AttemptConflict(f"application attempt already exists: {duplicate['id']}")
                conn.execute(
                    "INSERT INTO application_attempts (id, job_key, queue_id, state, generation, created_at) "
                    "VALUES (?, ?, ?, 'staged', 1, ?)", (attempt_id, key, queue_id, _now()),
                )
            else:
                current = _attempt(conn, attempt_id)
                if (current["state"], current["generation"], current["job_key"], current["queue_id"]) != (
                    "staged", previous_generation, key, queue_id,
                ):
                    raise AttemptConflict("restaging requires the current unapproved attempt, generation, and job")
                number = current["generation"] + 1
                conn.execute("UPDATE application_attempts SET generation = ? WHERE id = ?", (number, attempt_id))
            frozen = _json({"archive": draft.row, "letter_tex": draft.letter_tex, "rendering_inputs": inputs,
                            "queue_revision": queue_revision, "profile_revision": profile_revision})
            letter = None
            if draft.letter_pdf is not None and draft.letter_tex is not None and record.letter_filename is not None:
                letter = _pdf_info(draft.letter_pdf, draft.letter_tex, record.letter_filename, _pages_or_none(draft.letter_pdf))
            manifest = _json({
                "attempt_id": attempt_id, "generation": number, "job_key": key, "company": record.company,
                "role": record.role, "job_url": record.job_url, "date": record.date, "frozen_sha256": _sha(frozen),
                "resume": _pdf_info(draft.resume_pdf, draft.row["tex"], record.pdf_filename, record.pages), "letter": letter,
            })
            conn.execute("INSERT INTO application_generations VALUES (?, ?, ?, ?, ?, ?, ?)",
                         (attempt_id, number, manifest, _sha(manifest), frozen, draft.resume_pdf, draft.letter_pdf))
            return _summary(conn, _attempt(conn, attempt_id))

    def get(self, attempt_id: str, *, readonly: bool = False) -> dict:
        if readonly and not self.db.exists():
            raise AttemptNotFound("this application attempt does not exist")
        with connect(self.db, readonly=readonly) as conn, conn_snapshot(conn):
            return _summary(conn, _attempt(conn, attempt_id))

    def list_attempts(self, *, readonly: bool = False) -> list[dict]:
        if not self.db.exists():
            return []
        with connect(self.db, readonly=readonly) as conn, conn_snapshot(conn):
            return [_summary(conn, row) for row in conn.execute("SELECT * FROM application_attempts ORDER BY rowid DESC")]

    def attachable(self, key: str | None = None) -> list[dict]:
        """Attempts whose documents may still go onto a form, newest first; with ``key``, only that job's."""
        if not self.db.exists():
            return []
        with connect(self.db) as conn, conn_snapshot(conn):
            rows = conn.execute(
                f"SELECT * FROM application_attempts WHERE state IN ({', '.join('?' for _ in ATTACHABLE)}) "
                "AND (? IS NULL OR job_key = ?) ORDER BY rowid DESC", (*ATTACHABLE, key, key),
            ).fetchall()
            return [_summary(conn, row) for row in rows]

    def match(self, key: str) -> dict | None:
        """The one attachable attempt for exactly this job key; None when there are none or several."""
        found = self.attachable(key)
        if len(found) != 1 or "manifest" not in found[0]:
            return None
        attempt = found[0]
        manifest = attempt["manifest"]
        return {"id": attempt["id"], "generation": attempt["generation"], "manifest_sha256": attempt["manifest_sha256"],
                "company": manifest["company"], "role": manifest["role"], "has_letter": manifest["letter"] is not None}

    def artifact(self, attempt_id: str, number: int, kind: Literal["resume", "letter"]) -> tuple[bytes, str]:
        with connect(self.db) as conn, conn_snapshot(conn):
            generation = _generation(conn, _attempt(conn, attempt_id), number)
            for name, pdf, metadata in generation.artifacts():
                if name == kind:
                    return pdf, metadata["filename"]
            raise AttemptNotFound("this generation has no such attachment")

    def approve(self, attempt_id: str, number: int, digest: str, profile_revision: str | None,
                *, expected_job_key: str | None = None) -> dict:
        with connect(self.db) as conn, transaction(conn):
            if expected_job_key is not None and _attempt(conn, attempt_id)["job_key"] != expected_job_key:
                raise AttemptConflict("This browser document is for a different requisition.")
            return self._approve(conn, attempt_id, number, digest, profile_revision, submitted=False)[0]

    def _approve(self, conn: sqlite3.Connection, attempt_id: str, number: int, digest: str,
                 profile_revision: str | None, *, submitted: bool) -> tuple[dict, list[str]]:
        """Approve inside the caller's transaction. ``submitted``: the documents are already on a sent form,
        so drift since staging is returned as warnings rather than refused (the archive must say what was sent)."""
        attempt = _attempt(conn, attempt_id)
        frozen = _generation(conn, attempt)
        if (attempt["generation"], frozen.digest) != (number, digest):
            raise AttemptConflict("review is stale: open the current generation")
        if attempt["state"] not in {"staged", "awaiting_confirmation"}:
            raise AttemptConflict("only a staged attempt can be approved")
        drift = []
        if profile_revision != frozen.frozen["profile_revision"]:
            drift.append("profile changed since staging")
        if attempt["queue_id"] and _queue_snapshot(conn, attempt["queue_id"])[1] != frozen.frozen["queue_revision"]:
            drift.append("queue changed since staging")
        if drift and not submitted:
            raise AttemptConflict(f"{drift[0]}; restage before approval")
        if attempt["state"] == "awaiting_confirmation":
            _bind(attempt, number, digest)
            return _summary(conn, attempt), drift
        manifest = frozen.manifest
        _historical_conflict(conn, attempt["job_key"], manifest["company"], manifest["role"])
        archive_id = self.archive._free_id(conn, application_dir_name(
            date.fromisoformat(manifest["date"]), manifest["company"], manifest["role"],
        ))
        conn.execute("UPDATE application_attempts SET state = 'awaiting_confirmation', approved_at = ?, "
                     "approved_generation = ?, review_digest = ?, archive_id = ? WHERE id = ?",
                     (_now(), number, digest, archive_id, attempt_id))
        return _summary(conn, _attempt(conn, attempt_id)), drift

    def resolve(self, attempt_id: str, number: int, digest: str, action: str) -> dict:
        with connect(self.db) as conn, transaction(conn):
            attempt = _attempt(conn, attempt_id)
            transitions = {"cancelled": {"staged"}, "submission_unknown": {"awaiting_confirmation"},
                           "not_submitted": {"awaiting_confirmation", "submission_unknown"}}
            if action == "cancelled":
                # Cancellation releases the job without publishing anything, even if the blob is corrupt.
                current = conn.execute("SELECT manifest_sha256 FROM application_generations WHERE attempt_id = ? AND number = ?",
                                       (attempt_id, attempt["generation"])).fetchone()
                if current is None or (attempt["generation"], current[0]) != (number, digest):
                    raise AttemptConflict("cancellation must identify the current generation")
            else:
                _bind(attempt, number, digest)
            if attempt["state"] != action:
                if attempt["state"] not in transitions[action]:
                    raise AttemptConflict("this attempt cannot take that transition")
                conn.execute("UPDATE application_attempts SET state = ?, resolved_at = ? WHERE id = ?",
                             (action, _now() if action != "submission_unknown" else None, attempt_id))
            return _summary(conn, _attempt(conn, attempt_id))

    def purge(self, attempt_id: str) -> dict:
        """Delete an abandoned (cancelled or not submitted) attempt's staged documents and their inputs.

        The attempt row stays, so its history still shows; purging again is a no-op. The database
        trigger refuses the delete for any other state, whatever the caller."""
        with connect(self.db) as conn, transaction(conn):
            attempt = _attempt(conn, attempt_id)
            if attempt["state"] not in {"cancelled", "not_submitted"}:
                raise AttemptConflict("only a cancelled or not-submitted attempt can be purged")
            conn.execute("DELETE FROM application_generations WHERE attempt_id = ?", (attempt_id,))
            return _summary(conn, attempt)

    def confirm_submitted(self, attempt_id: str, number: int, digest: str, note: str | None,
                          profile_revision: str | None, *, browser_reviewed: bool = False) -> dict:
        """The user says they sent exactly this generation (from Tailor or from the extension's tab):
        approve if not yet approved, with drift since staging noted rather than refused, then confirm
        and finalize. Bound to the generation and digest; repeating it once applied changes nothing."""
        # The confirmation commits on its own, before publication: a disk failure cannot erase testimony.
        with connect(self.db) as conn, transaction(conn):
            attempt = _attempt(conn, attempt_id)
            if attempt["generation"] != number:
                raise AttemptConflict("the documents confirmed are not the current generation (it was staged again)")
            if browser_reviewed and attempt["state"] not in {"awaiting_confirmation", "confirmed_pending_archive", "applied"}:
                raise AttemptConflict("Review the current form before recording a browser submission.")
            if note and note.startswith(BROWSER_CONFIRMATION_PREFIX):
                note = f"User note: {note}"
            if attempt["state"] in {"staged", "awaiting_confirmation"}:
                _, drift = self._approve(conn, attempt_id, number, digest, profile_revision, submitted=True)
                warning = "; ".join(f"warning: {d}" for d in drift)
                note = " | ".join(part for part in (note, warning) if part) or None
                if browser_reviewed:
                    note = BROWSER_CONFIRMATION_PREFIX + (note or "")
                _confirm(conn, _attempt(conn, attempt_id), number, digest, note)
            elif attempt["state"] == "submission_unknown":
                _confirm(conn, attempt, number, digest, note)
            elif attempt["state"] in {"confirmed_pending_archive", "applied"}:
                _bind(attempt, number, digest)
            else:
                raise AttemptConflict("this attempt was resolved in Tailor; it can't be confirmed from the form")
        return self.finalize(attempt_id)

    def finalize(self, attempt_id: str) -> dict:
        # BEGIN IMMEDIATE serializes filesystem publication, retries, and legacy restore/remove across processes.
        with connect(self.db) as conn, transaction(conn):
            attempt = _attempt(conn, attempt_id)
            if attempt["state"] not in {"confirmed_pending_archive", "applied"}:
                raise AttemptConflict("explicit submission confirmation is required before finalization")
            staged = _generation(conn, attempt)
            _bind(attempt, staged.manifest["generation"], staged.digest)
            archive_id = self.archive._checked(attempt["archive_id"])
            existing = self.archive._live_row(conn, archive_id)
            if attempt["state"] == "applied":
                if (existing is None or existing["pk"] != attempt["application_pk"]
                        or existing["pdf_sha256"] != staged.manifest["resume"]["sha256"]
                        or existing["letter_filename"] != staged.frozen["archive"]["letter_filename"]):
                    raise ArtifactConflict("linked archive record mismatches the attempt; archive repair required")
            elif existing is not None:
                raise ArtifactConflict("archive reservation collides with an existing record")
            if attempt["queue_id"]:
                queue = conn.execute("SELECT application_id FROM queue WHERE id = ?", (attempt["queue_id"],)).fetchone()
                # Older versions could delete the queue row after confirmation. Archive the
                # evidence and keep the attempt reservation even when there is no row to update.
                if attempt["state"] != "applied" and queue is not None and queue["application_id"] is not None:
                    raise AttemptConflict("confirmed attempt has a conflicting queue association")
                if attempt["state"] == "applied" and queue is not None and queue["application_id"] != archive_id:
                    raise ArtifactConflict("queue no longer matches the archive; archive repair required")
            root = self.archive.root
            if root.is_symlink() or root.is_junction():
                raise ArtifactConflict("archive directory must not be a link")
            root.mkdir(parents=True, exist_ok=True)
            if staged.letter is None and os.path.lexists(self.archive.letter_file(archive_id)):
                raise ArtifactConflict("unexpected cover letter at the archive reservation")
            for kind, pdf, info in staged.artifacts():
                path = self.archive.pdf_file(archive_id) if kind == "resume" else self.archive.letter_file(archive_id)
                _publish(path, pdf, info)
            _sync_directory(root)
            _sync_directory(root.parent)
            if existing is None:
                insert_row(conn, {**staged.frozen["archive"], "id": archive_id, "created_at": attempt["confirmed_at"]})
                existing = self.archive._live_row(conn, archive_id)
                assert existing is not None
                if attempt["queue_id"]:
                    conn.execute("UPDATE queue SET application_id = ?, applied_at = ?, apply_status = 'applied', "
                                 "apply_note = NULL WHERE id = ?", (archive_id, attempt["confirmed_at"], attempt["queue_id"]))
                conn.execute("UPDATE application_attempts SET state = 'applied', application_pk = ? WHERE id = ?",
                             (existing["pk"], attempt_id))
                existing = self.archive._live_row(conn, archive_id)
                assert existing is not None
            return {"attempt": _summary(conn, _attempt(conn, attempt_id)), "record": self.archive._record(existing).model_dump()}

    def recover(self) -> None:
        if not self.db.exists():
            return
        with connect(self.db) as conn:
            pending = conn.execute("SELECT id FROM application_attempts WHERE state = 'confirmed_pending_archive'").fetchall()
        for row in pending:
            try:
                self.finalize(row["id"])
            except (AttemptConflict, OSError, sqlite3.Error):
                log.warning("Could not recover the confirmed application attempt %s; repair or retry finalization", row["id"])

