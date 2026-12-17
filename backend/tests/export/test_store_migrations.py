"""Migration regressions against synthetic, on-disk databases (never the user's home)."""

import hashlib
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

from app.export.store import DB_FILE, SCHEMA_VERSION, _SCHEMA, _V2, _V3, _V4, _V5, _V6, _V7, _V8, connect


@pytest.mark.parametrize(
    ("version", "date_column"),
    [(0, None), (7, None), (8, "event_time"), (8, "applied_at"), (9, "applied_at"), (9, "event_time")],
    ids=["fresh", "pre-v8", "valid-v8", "affected-v8", "affected-v9", "valid-v9"],
)
def test_suggestion_migration_preserves_history(home: Path, version: int, date_column: str | None) -> None:
    path = home / DB_FILE
    pdf_bytes = b"synthetic archived PDF bytes"
    pdf_hash = hashlib.sha256(pdf_bytes).hexdigest()
    pdf = home / "applications" / "fixture.pdf"
    if version:
        pdf.parent.mkdir()
        pdf.write_bytes(pdf_bytes)
        with closing(sqlite3.connect(path)) as conn, conn:
            conn.executescript(_SCHEMA)
            for batch in (_V2, _V3, _V4, _V5, _V6, _V7):
                for statement in batch:
                    conn.execute(statement)
            if version >= 8:
                conn.execute("ALTER TABLE status_suggestions ADD COLUMN event_date TEXT")
                if date_column == "event_time":
                    conn.execute("ALTER TABLE status_suggestions ADD COLUMN event_time TEXT")
                else:
                    conn.execute("ALTER TABLE status_suggestions ADD COLUMN applied_at TEXT")
            if version >= 9:
                conn.execute("ALTER TABLE queue ADD COLUMN apply_status TEXT")
                conn.execute("ALTER TABLE queue ADD COLUMN apply_note TEXT")
            conn.execute(
                "INSERT INTO applications (pk, id, date, company, role, created_at, profile_version, "
                "pdf_filename, pdf_title, pdf_sha256, status) VALUES "
                "(7, 'fixture', '2026-01-02', 'Example', 'Analyst', '2026-01-02', 'fixture-profile', "
                "'fixture.pdf', 'Fixture', ?, 'interviewing')", (pdf_hash,),
            )
            conn.execute(
                "INSERT INTO queue (id, added_at, posting, application_id, applied_at) VALUES "
                "('q_saved0000', '2026-01-01', 'Saved posting', 'fixture', '2026-01-02'), "
                "('q_pending00', '2026-01-01', 'Pending posting', NULL, NULL)"
            )
            if version >= 9:
                conn.execute("UPDATE queue SET apply_status = 'applied' WHERE id = 'q_saved0000'")
                conn.execute("UPDATE queue SET apply_note = 'keep this' WHERE id = 'q_pending00'")
            conn.execute(
                "INSERT INTO status_suggestions (id, application_pk, status, reason, message_id, "
                "email_date, created_at) VALUES (13, 7, 'interviewing', 'Fixture reason', 'mail-13', "
                "'2026-01-03', '2026-01-03')"
            )
            if version >= 8:
                conn.execute("UPDATE status_suggestions SET event_date = '2026-01-04'")
            if date_column == "event_time":
                conn.execute("UPDATE status_suggestions SET event_time = '14:30'")
            elif date_column == "applied_at":
                conn.execute("UPDATE status_suggestions SET applied_at = 'legacy value'")
            original = conn.execute("SELECT * FROM applications").fetchall()
            conn.execute(f"PRAGMA user_version = {version}")

    # Check twice: the production connector must migrate and then reopen without changing data.
    for _ in range(2):
        with connect(path) as conn:
            columns = {row["name"] for row in conn.execute("PRAGMA table_info(status_suggestions)")}
            assert {"event_date", "event_time"} <= columns
            assert ("applied_at" in columns) == (date_column == "applied_at")
            assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
            assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
            suggestions = conn.execute(
                "SELECT id, application_pk, reason, message_id, event_date, event_time FROM status_suggestions"
            ).fetchall()
            if not version:
                assert suggestions == []
                assert conn.execute("SELECT 1 FROM applications").fetchall() == []
                continue
            assert [tuple(row) for row in suggestions] == [
                (13, 7, "Fixture reason", "mail-13", "2026-01-04" if version >= 8 else None,
                 "14:30" if date_column == "event_time" else None)
            ]
            if date_column == "applied_at":
                assert conn.execute("SELECT applied_at FROM status_suggestions").fetchone()[0] == "legacy value"
            assert [tuple(row) for row in conn.execute("SELECT * FROM applications")] == original
            queue = conn.execute(
                "SELECT application_id, applied_at, apply_status, apply_note FROM queue ORDER BY pk"
            ).fetchall()
            assert [tuple(row) for row in queue] == [
                ("fixture", "2026-01-02", "applied", None),
                (None, None, None, "keep this" if version == 9 else None),
            ]
            assert pdf.read_bytes() == pdf_bytes


def test_unrecognized_v9_layout_does_not_advance_version(home: Path) -> None:
    path = home / DB_FILE
    with connect(path) as conn:
        conn.execute("ALTER TABLE status_suggestions DROP COLUMN event_time")
        conn.execute("PRAGMA user_version = 9")

    with pytest.raises(RuntimeError, match="unexpected status_suggestions schema"), connect(path):
        pass

    with closing(sqlite3.connect(path)) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 9
        assert "event_time" not in {row[1] for row in conn.execute("PRAGMA table_info(status_suggestions)")}


def test_v8_database_keeps_every_application_and_queue_row(home: Path) -> None:
    path = home / DB_FILE
    with closing(sqlite3.connect(path)) as conn, conn:
        conn.executescript(_SCHEMA)
        for batch in (_V2, _V3, _V4, _V5, _V6, _V7, _V8):
            for statement in batch:
                conn.execute(statement)
        for pk, company in ((1, "Acme"), (2, "Initech"), (3, "Globex")):
            conn.execute(
                "INSERT INTO applications (pk, id, date, company, role, created_at, profile_version, "
                "pdf_filename, pdf_title, pdf_sha256, status) VALUES "
                "(?, ?, '2026-11-0' || ?, ?, 'Analyst', '2026-11-01', 'p', 'r.pdf', 'R', ?, 'applied')",
                (pk, f"app-{pk}", pk, company, f"{pk:064x}"),
            )
        conn.execute(
            "INSERT INTO queue (id, added_at, posting, company, application_id, applied_at) VALUES "
            "('q_applied00', '2026-11-01', 'Posting one', 'Acme', 'app-1', '2026-11-02'), "
            "('q_waiting00', '2026-11-03', 'Posting two', 'Umbrella', NULL, NULL)"
        )
        applications = conn.execute("SELECT * FROM applications ORDER BY pk").fetchall()
        queue = conn.execute("SELECT * FROM queue ORDER BY pk").fetchall()
        conn.execute("PRAGMA user_version = 8")

    with connect(path) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION == 12
        assert [tuple(row) for row in conn.execute("SELECT * FROM applications ORDER BY pk")] == applications
        upgraded = conn.execute("SELECT * FROM queue ORDER BY pk").fetchall()
        assert [tuple(row)[: len(queue[0])] for row in upgraded] == queue
        assert [(row["id"], row["apply_status"]) for row in upgraded] == [("q_applied00", "applied"), ("q_waiting00", None)]
        assert conn.execute("SELECT COUNT(*) FROM application_attempts").fetchone()[0] == 0


_V11_TRIGGER = """CREATE TRIGGER application_generation_no_delete BEFORE DELETE ON application_generations
    BEGIN SELECT RAISE(ABORT, 'staged generation is immutable'); END"""


def _v11_with_attempts(path: Path) -> None:
    """A V11 database holding one attempt in each end state, each with one generation."""
    with connect(path) as conn:  # the current schema, then put the V11 trigger back
        conn.execute("DROP TRIGGER application_generation_no_delete")
        conn.execute(_V11_TRIGGER)
        conn.execute(
            "INSERT INTO applications (pk, id, date, company, role, created_at, profile_version, pdf_filename, "
            "pdf_title, pdf_sha256) VALUES (1, 'app-1', '2026-11-01', 'Acme', 'Analyst', '2026-11-01', 'p', "
            "'r.pdf', 'R', ?)", ("0" * 64,),
        )
        approved = "'2026-11-01', 'd', 1"
        for attempt_id, state, extra in (
            ("a_cancelled", "cancelled", "NULL, NULL, NULL, NULL, NULL, NULL"),
            ("a_notsent", "not_submitted", f"{approved}, NULL, NULL, NULL"),
            ("a_staged", "staged", "NULL, NULL, NULL, NULL, NULL, NULL"),
            ("a_applied", "applied", f"{approved}, '2026-11-02', 'app-1', 1"),
        ):
            conn.execute(
                "INSERT INTO application_attempts (id, job_key, queue_id, state, generation, created_at, approved_at, "
                f"review_digest, approved_generation, confirmed_at, archive_id, application_pk) VALUES "
                f"(?, ?, NULL, ?, 1, '2026-11-01', {extra})", (attempt_id, f"manual:{attempt_id}:x", state),
            )
            conn.execute("INSERT INTO application_generations VALUES (?, 1, '{}', 'm', '{}', X'25504446', NULL)", (attempt_id,))
        conn.execute("PRAGMA user_version = 11")


def test_v11_database_upgrades_with_every_generation_kept(home: Path) -> None:
    path = home / DB_FILE
    _v11_with_attempts(path)
    with closing(sqlite3.connect(path)) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 11
        before = conn.execute("SELECT * FROM application_generations ORDER BY attempt_id").fetchall()
        with pytest.raises(sqlite3.IntegrityError, match="immutable"), conn:
            conn.execute("DELETE FROM application_generations WHERE attempt_id = 'a_cancelled'")  # V11 refuses all

    with connect(path) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 12
        assert [tuple(r) for r in conn.execute("SELECT * FROM application_generations ORDER BY attempt_id")] == before


@pytest.mark.parametrize(("attempt_id", "deletable"), [
    ("a_cancelled", True), ("a_notsent", True), ("a_staged", False), ("a_applied", False),
])
def test_v12_trigger_allows_deleting_only_abandoned_generations_even_in_raw_sql(home: Path, attempt_id, deletable) -> None:
    path = home / DB_FILE
    _v11_with_attempts(path)
    with connect(path):
        pass  # migrate to V12
    with closing(sqlite3.connect(path)) as conn:
        if deletable:
            with conn:
                conn.execute("DELETE FROM application_generations WHERE attempt_id = ?", (attempt_id,))
        else:
            with pytest.raises(sqlite3.IntegrityError, match="immutable"), conn:
                conn.execute("DELETE FROM application_generations WHERE attempt_id = ?", (attempt_id,))
        left = conn.execute("SELECT COUNT(*) FROM application_generations WHERE attempt_id = ?", (attempt_id,)).fetchone()[0]
        assert left == (0 if deletable else 1)
        with pytest.raises(sqlite3.IntegrityError, match="immutable"), conn:
            conn.execute("UPDATE application_generations SET manifest = 'x'")  # updates stay refused for every state
