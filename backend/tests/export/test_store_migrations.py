"""Migration regressions against synthetic, on-disk databases (never the user's home)."""

import hashlib
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

from app.export.store import DB_FILE, SCHEMA_VERSION, _SCHEMA, _V2, _V3, _V4, _V5, _V6, _V7, connect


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
