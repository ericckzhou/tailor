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
SCHEMA_VERSION = 8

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
        conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")


@contextmanager
def connect(path: Path) -> Iterator[sqlite3.Connection]:
    """Open the database (creating and migrating it if needed) for one operation."""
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
