"""SQLite storage for application details: ``<home>/tailor.db``.

PDFs are not stored here: they stay as plain files the user can attach to an
application. Everything else about an application (company, role, posting,
tailoring report, edits, the LaTeX and resume content) is one row.

Connections are opened per operation, so the store is safe to use from the
API's worker threads. Writes run in explicit ``BEGIN IMMEDIATE`` transactions.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path

__all__ = ["COLUMNS", "DB_FILE", "SCHEMA_VERSION", "connect", "transaction"]

DB_FILE = "tailor.db"
SCHEMA_VERSION = 12

COLUMNS = (
    "id",
    "date",
    "company",
    "role",
    "job_url",
    "created_at",
    "profile_version",
    "pdf_filename",
    "pdf_title",
    "pdf_sha256",
    "pages",
    "tailored",
    "coverage",
    "status",
    "status_updated",
    "posting",
    "report",
    "edits",
    "tex",
    "resume_yml",
    "removed_at",
    "trash_name",
    "salary_min",
    "salary_max",
    "salary_currency",
    "salary_period",
    "tracking_url",
    "cover_letter",
    "letter_filename",
)

_SCHEMA = """
CREATE TABLE applications (
    pk              INTEGER PRIMARY KEY,
    id              TEXT NOT NULL,              -- <date>_<company>_<role>[-N], also the PDF folder name
    date            TEXT NOT NULL,
    company         TEXT NOT NULL,
    role            TEXT NOT NULL,
    job_url         TEXT,
    created_at      TEXT NOT NULL,
    profile_version TEXT NOT NULL,
    pdf_filename    TEXT NOT NULL,
    pdf_title       TEXT NOT NULL,
    pdf_sha256      TEXT NOT NULL,
    pages           INTEGER,
    tailored        INTEGER NOT NULL DEFAULT 0,
    coverage        REAL,
    status          TEXT NOT NULL DEFAULT 'applied',
    status_updated  TEXT,
    posting         TEXT,
    report          TEXT,                       -- JSON: what was picked, dropped and matched
    edits           TEXT,                       -- JSON: this resume's own rewordings, skills and terms
    tex             TEXT,
    resume_yml      TEXT,
    removed_at      TEXT,                       -- set when deleted, the row is kept
    trash_name      TEXT                        -- folder name under applications/.trash, if moved there
);
CREATE UNIQUE INDEX applications_live_id ON applications(id) WHERE removed_at IS NULL;
"""

# Version 2: the pay the posting offered, read from what the user saved (NULL when none).
_V2 = (
    "ALTER TABLE applications ADD COLUMN salary_min REAL",
    "ALTER TABLE applications ADD COLUMN salary_max REAL",
    "ALTER TABLE applications ADD COLUMN salary_currency TEXT",  # ISO code, e.g. USD
    "ALTER TABLE applications ADD COLUMN salary_period TEXT",  # year, month or hour
)

# Version 3: where to check on an application, and its milestones (assessments, interviews,
# offer deadlines). Events hang off ``pk``, not ``id``, so they follow a row through remove
# and a restore that gives it a new id. Dates are local ``YYYY-MM-DD``; ``at_time`` is
# ``HH:MM`` or NULL for all day.
_V3 = (
    "ALTER TABLE applications ADD COLUMN tracking_url TEXT",
    """CREATE TABLE application_events (
        id              INTEGER PRIMARY KEY,
        application_pk  INTEGER NOT NULL REFERENCES applications(pk),
        kind            TEXT NOT NULL,
        on_date         TEXT NOT NULL,
        at_time         TEXT,
        title           TEXT,
        notes           TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT
    )""",
    "CREATE INDEX application_events_by_date ON application_events(on_date, at_time)",
    "CREATE INDEX application_events_by_application ON application_events(application_pk)",
)


# Version 4: the cover letter sent with the application (JSON: greeting, paragraphs with
# their evidence, closing) and the name its PDF is downloaded as. The PDF itself is
# applications/<id>.letter.pdf. Both NULL when no letter was sent.
_V4 = (
    "ALTER TABLE applications ADD COLUMN cover_letter TEXT",
    "ALTER TABLE applications ADD COLUMN letter_filename TEXT",
)


# Version 5: jobs the user means to apply to (the "To apply" queue). ``application_id`` is set
# once the job's application is saved; ``posting`` is the posting text, read from its link or
# pasted, and never more than MAX_POSTING_CHARS.
_V5 = (
    """CREATE TABLE queue (
        pk              INTEGER PRIMARY KEY,
        id              TEXT NOT NULL UNIQUE,
        added_at        TEXT NOT NULL,
        company         TEXT,
        role            TEXT,
        job_url         TEXT,
        posting         TEXT NOT NULL,
        application_id  TEXT,
        applied_at      TEXT
    )""",
    "CREATE INDEX queue_by_added ON queue(added_at)",
)


# Version 6: what the prep agent made for a queued job. ``prep_status`` is waiting, preparing,
# ready or failed (NULL before it was ever asked); ``prep`` is its JSON (see app.to_apply.prep).
_V6 = (
    "ALTER TABLE queue ADD COLUMN prep_status TEXT",
    "ALTER TABLE queue ADD COLUMN prep TEXT",
)


# Version 7: status changes pal proposes from the user's mail (see app.suggestions). Rows hang off
# ``applications.pk`` like milestones; one email is suggested once per application, whatever the
# user did with it. ``state`` is pending, accepted or dismissed. No email text is kept: only
# Gmail's message id (to link to it), the email's date and pal's one-line reason.
_V7 = (
    """CREATE TABLE status_suggestions (
        id              INTEGER PRIMARY KEY,
        application_pk  INTEGER NOT NULL REFERENCES applications(pk),
        status          TEXT NOT NULL,
        reason          TEXT NOT NULL,
        message_id      TEXT NOT NULL,
        email_date      TEXT NOT NULL,
        created_at      TEXT NOT NULL,
        state           TEXT NOT NULL DEFAULT 'pending',
        decided_at      TEXT,
        UNIQUE (application_pk, message_id)
    )""",
    "CREATE INDEX status_suggestions_by_state ON status_suggestions(state)",
)


# Version 8: the day (and time, if it says) an email gives for the step it suggests: an interview,
# an assessment's deadline or an offer's. Accepting the suggestion adds it as a milestone.
_V8 = (
    "ALTER TABLE status_suggestions ADD COLUMN event_date TEXT",
    "ALTER TABLE status_suggestions ADD COLUMN event_time TEXT",
)

# Version 9: the outcome of applying to a queued job. ``apply_status`` is NULL (queued, not
# attempted yet), staged, blocked, failed or applied (terminal); ``apply_note`` is the one-line
# reason the outcome endpoint requires for blocked/failed. Backfilled from rows that already have
# an application saved, so an upgraded database keeps its history. (State machine:
# .hermes/plans/2026-12-15_030100-tailor-autoapply.md.)
_V9 = (
    "ALTER TABLE queue ADD COLUMN apply_status TEXT",
    "ALTER TABLE queue ADD COLUMN apply_note TEXT",
    "UPDATE queue SET apply_status = 'applied' WHERE application_id IS NOT NULL",
)


# V11 is additive: no historical row is promoted into a confirmed attempt.
_V11 = (
    """CREATE TABLE application_attempts (
        id TEXT PRIMARY KEY NOT NULL,
        job_key TEXT NOT NULL,
        queue_id TEXT,
        state TEXT NOT NULL CHECK (state IN (
            'staged', 'awaiting_confirmation', 'submission_unknown',
            'confirmed_pending_archive', 'applied', 'cancelled', 'not_submitted'
        )),
        generation INTEGER NOT NULL CHECK (generation > 0),
        created_at TEXT NOT NULL,
        approved_at TEXT,
        review_digest TEXT,
        approved_generation INTEGER,
        confirmed_at TEXT,
        confirmation_note TEXT,
        resolved_at TEXT,
        archive_id TEXT UNIQUE,
        application_pk INTEGER UNIQUE REFERENCES applications(pk),
        CHECK (state NOT IN ('awaiting_confirmation', 'submission_unknown', 'confirmed_pending_archive', 'applied')
               OR (approved_at IS NOT NULL AND review_digest IS NOT NULL AND approved_generation IS generation)),
        CHECK (state NOT IN ('confirmed_pending_archive', 'applied') OR (confirmed_at IS NOT NULL AND archive_id IS NOT NULL)),
        CHECK ((state = 'applied') = (application_pk IS NOT NULL))
    )""",
    "CREATE UNIQUE INDEX attempts_job_live ON application_attempts(job_key) WHERE state NOT IN ('cancelled', 'not_submitted')",
    "CREATE UNIQUE INDEX attempts_queue_live ON application_attempts(queue_id) WHERE state NOT IN ('cancelled', 'not_submitted')",
    """CREATE TABLE application_generations (
        attempt_id TEXT NOT NULL REFERENCES application_attempts(id),
        number INTEGER NOT NULL CHECK (number > 0),
        manifest TEXT NOT NULL,
        manifest_sha256 TEXT NOT NULL,
        frozen TEXT NOT NULL,
        resume_pdf BLOB NOT NULL,
        letter_pdf BLOB,
        PRIMARY KEY (attempt_id, number)
    )""",
    """CREATE TRIGGER application_generation_immutable BEFORE UPDATE ON application_generations
        BEGIN SELECT RAISE(ABORT, 'staged generation is immutable'); END""",
    """CREATE TRIGGER application_generation_no_delete BEFORE DELETE ON application_generations
        BEGIN SELECT RAISE(ABORT, 'staged generation is immutable'); END""",
)


# Version 12: a cancelled or not-submitted attempt's documents may be purged (ApplicationAttempts.purge);
# everything else about a generation stays immutable, and the attempt row stays for dedupe history.
#
# Downgrade to V11 (before running older code on this file; restoring a backup also works):
#   DROP TRIGGER application_generation_no_delete;
#   CREATE TRIGGER application_generation_no_delete BEFORE DELETE ON application_generations
#       BEGIN SELECT RAISE(ABORT, 'staged generation is immutable'); END;
#   PRAGMA user_version = 11;
_V12 = (
    "DROP TRIGGER application_generation_no_delete",
    """CREATE TRIGGER application_generation_no_delete BEFORE DELETE ON application_generations
        WHEN COALESCE((SELECT state FROM application_attempts WHERE id = OLD.attempt_id), '')
             NOT IN ('cancelled', 'not_submitted')
        BEGIN SELECT RAISE(ABORT, 'staged generation is immutable'); END""",
)

def _migrate(conn: sqlite3.Connection) -> None:
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    if version == SCHEMA_VERSION:
        return
    if version > SCHEMA_VERSION:
        raise RuntimeError(
            f"{DB_FILE} was upgraded by a newer tailor (schema {version}, this one knows {SCHEMA_VERSION});"
            " restart tailor to load the update"
        )
    with transaction(conn):
        # Read again under the write lock: the other process (the app or tailor-mcp) may have just upgraded it.
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version >= SCHEMA_VERSION:
            return
        if version < 1:
            for statement in filter(str.strip, _SCHEMA.split(";")):
                conn.execute(statement)
        if version < 2:
            for statement in _V2:
                conn.execute(statement)
        if version < 3:
            for statement in _V3:
                conn.execute(statement)
        if version < 4:
            for statement in _V4:
                conn.execute(statement)
        if version < 5:
            for statement in _V5:
                conn.execute(statement)
        if version < 6:
            for statement in _V6:
                conn.execute(statement)
        if version < 7:
            for statement in _V7:
                conn.execute(statement)
        if version < 8:
            for statement in _V8:
                conn.execute(statement)
        if version < 9:
            for statement in _V9:
                conn.execute(statement)
        if version < 10:
            # Some V9 files ran a broken V8 migration that added applied_at instead.
            # Keep that column and any values: they are not known to be event times.
            columns = {row[1] for row in conn.execute("PRAGMA table_info(status_suggestions)")}
            if "event_time" not in columns:
                if not {"event_date", "applied_at"} <= columns:
                    raise RuntimeError("unexpected status_suggestions schema; cannot repair event_time")
                conn.execute("ALTER TABLE status_suggestions ADD COLUMN event_time TEXT")
        if version < 11:
            for statement in _V11:
                conn.execute(statement)
        if version < 12:
            for statement in _V12:
                conn.execute(statement)
        conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")


class StorageNotReady(sqlite3.OperationalError):
    pass


@contextmanager
def connect(path: Path, *, readonly: bool = False) -> Iterator[sqlite3.Connection]:
    """Open the database for one operation. A read-only caller never creates or migrates it."""
    if readonly:
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, isolation_level=None, timeout=10)) as conn:
            conn.row_factory = sqlite3.Row
            if conn.execute("PRAGMA user_version").fetchone()[0] != SCHEMA_VERSION:
                raise StorageNotReady("Tailor must finish its database migration before serving agent reads.")
            yield conn
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path, isolation_level=None, timeout=10)) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=FULL")
        _migrate(conn)
        yield conn


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Run the block in one write transaction: committed if it returns, rolled back if it raises."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    conn.execute("COMMIT")
