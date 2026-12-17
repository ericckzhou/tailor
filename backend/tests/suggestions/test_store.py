"""Status suggestions: what pal proposes from your mail, waiting for you to accept or dismiss."""

import sqlite3
from datetime import date
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.export.archive import ApplicationArchive, ApplicationNotFound, ApplicationRequest
from app.export.events import ApplicationEvents, EventBody
from app.export.store import SCHEMA_VERSION
from app.latex.importer import import_resume
from app.models.resume import Resume
from app.suggestions.store import (
    SuggestionBody,
    SuggestionNotFound,
    SuggestionStale,
    StatusSuggestions,
    gmail_link,
    moves_forward,
)

FAKE_PDF = b"%PDF-1.5 fake"


@pytest.fixture
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


@pytest.fixture
def archive(home: Path) -> ApplicationArchive:
    return ApplicationArchive(home)


@pytest.fixture
def suggestions(archive: ApplicationArchive) -> StatusSuggestions:
    return StatusSuggestions(archive)


def create(archive: ApplicationArchive, resume: Resume, company: str = "Acme") -> str:
    return archive.create(
        resume, ApplicationRequest(company=company, role="SWE", on=date(2026, 11, 30)), lambda tex: FAKE_PDF
    ).id


def body(**overrides) -> SuggestionBody:
    values = {
        "status": "interviewing",
        "reason": "Recruiter asked to book a first interview.",
        "message_id": "18c2f0a9b7d3e1f4",
        "email_date": "2026-12-01",
    }
    values.update(overrides)
    return SuggestionBody.model_validate(values)


# -- rules ---------------------------------------------------------------------


@pytest.mark.parametrize(
    ("current", "new", "expected"),
    [
        ("applied", "assessment", True),
        ("applied", "interviewing", True),
        ("assessment", "interviewing", True),
        ("interviewing", "offer", True),
        ("interviewing", "assessment", False),  # never backwards
        ("offer", "interviewing", False),
        ("interviewing", "interviewing", False),  # nothing to change
        ("applied", "rejected", True),
        ("offer", "rejected", True),  # an offer can still be withdrawn by them
        ("rejected", "rejected", False),
        ("rejected", "interviewing", False),  # a closed application stays closed
        ("withdrawn", "offer", False),
    ],
)
def test_moves_forward(current: str, new: str, expected: bool) -> None:
    assert moves_forward(current, new) is expected


@pytest.mark.parametrize(
    "values",
    [
        {"status": "applied"},  # pal only confirms applications, it never sets them back to applied
        {"status": "withdrawn"},  # withdrawing is the user's own decision
        {"status": "hired"},
        {"reason": ""},
        {"reason": "line one\nline two"},
        {"reason": "x" * 301},
        {"message_id": "abc"},
        {"message_id": "18c2f0a9/../../x"},
        {"email_date": "2026-13-01"},
        {"email_date": "01/12/2026"},
        {"extra": "field"},
    ],
)
def test_body_rejects_bad_values(values: dict) -> None:
    with pytest.raises(ValidationError):
        body(**values)


def test_reason_is_trimmed() -> None:
    assert body(reason="  Asked for an interview.  ").reason == "Asked for an interview."


def test_gmail_link_is_built_from_the_message_id() -> None:
    assert gmail_link("18c2f0a9b7d3e1f4") == "https://mail.google.com/mail/u/0/#all/18c2f0a9b7d3e1f4"


# -- store ---------------------------------------------------------------------


def test_nothing_pending_without_creating_the_database(home: Path, suggestions: StatusSuggestions) -> None:
    assert suggestions.pending() == []
    assert not (home / "tailor.db").exists()


def test_schema_has_suggestions(home: Path, archive, resume) -> None:
    create(archive, resume)
    with sqlite3.connect(home / "tailor.db") as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION >= 7
        assert conn.execute("SELECT name FROM sqlite_master WHERE name = 'status_suggestions'").fetchone()


def test_add_then_list_pending(archive, suggestions, resume) -> None:
    app_id = create(archive, resume, "Initech")
    outcome, made = suggestions.add(app_id, body())
    assert outcome == "created"
    assert made is not None
    assert made.application_id == app_id
    assert (made.company, made.role, made.current_status, made.status) == ("Initech", "SWE", "applied", "interviewing")
    assert made.gmail_url.endswith("#all/18c2f0a9b7d3e1f4")
    assert suggestions.pending() == [made]


def test_same_email_for_same_application_is_kept_once(archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    suggestions.add(app_id, body())
    outcome, made = suggestions.add(app_id, body(reason="Said again"))
    assert (outcome, made) == ("duplicate", None)
    assert len(suggestions.pending()) == 1


def test_a_dismissed_email_is_never_suggested_again(archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    _, made = suggestions.add(app_id, body())
    suggestions.dismiss(made.id)
    assert suggestions.add(app_id, body()) == ("duplicate", None)
    assert suggestions.pending() == []


def test_a_backwards_move_is_not_recorded(archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    archive.set_status(app_id, "offer")
    assert suggestions.add(app_id, body(status="assessment")) == ("not_forward", None)
    assert suggestions.pending() == []


def test_unknown_application(suggestions, archive, resume) -> None:
    create(archive, resume)
    with pytest.raises(ApplicationNotFound):
        suggestions.add("2026-11-30_nobody_swe", body())


def test_accept_changes_the_status(archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    _, made = suggestions.add(app_id, body(status="rejected"))
    record = suggestions.accept(made.id)
    assert record.status == "rejected"
    assert archive.get(app_id).status == "rejected"
    assert suggestions.pending() == []
    with pytest.raises(SuggestionNotFound):
        suggestions.accept(made.id)


def test_dismiss_leaves_the_status(archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    _, made = suggestions.add(app_id, body())
    suggestions.dismiss(made.id)
    assert archive.get(app_id).status == "applied"
    with pytest.raises(SuggestionNotFound):
        suggestions.dismiss(made.id)


def test_unknown_suggestion(archive, suggestions, resume) -> None:
    create(archive, resume)
    with pytest.raises(SuggestionNotFound):
        suggestions.accept(999)
    with pytest.raises(SuggestionNotFound):
        suggestions.dismiss(999)


def test_hidden_once_you_moved_the_status_yourself(archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    _, made = suggestions.add(app_id, body(status="interviewing"))
    archive.set_status(app_id, "interviewing")
    assert suggestions.pending() == []
    with pytest.raises(SuggestionStale):
        suggestions.accept(made.id)
    assert archive.get(app_id).status == "interviewing"


def test_hidden_while_the_application_is_deleted_and_back_after_restore(archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    suggestions.add(app_id, body())
    archive.remove(app_id)
    assert suggestions.pending() == []
    restored = archive.restore(app_id)
    [back] = suggestions.pending()
    assert back.application_id == restored.id


def test_newest_email_first(archive, suggestions, resume) -> None:
    first = create(archive, resume, "Acme")
    second = create(archive, resume, "Initech")
    suggestions.add(first, body(message_id="aaaaaaaa01", email_date="2026-11-30"))
    suggestions.add(second, body(message_id="aaaaaaaa02", email_date="2026-12-01"))
    assert [s.company for s in suggestions.pending()] == ["Initech", "Acme"]


def test_old_database_is_upgraded(home: Path, archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    with sqlite3.connect(home / "tailor.db") as conn:
        conn.execute("DROP TABLE status_suggestions")
        conn.execute("ALTER TABLE queue DROP COLUMN apply_status")
        conn.execute("ALTER TABLE queue DROP COLUMN apply_note")
        conn.execute("DROP TABLE application_generations")  # V11 tables, and their indexes and triggers
        conn.execute("DROP TABLE application_attempts")
        conn.execute("PRAGMA user_version = 6")
    outcome, _ = suggestions.add(app_id, body())
    assert outcome == "created"


def test_newer_database_says_to_restart(home: Path, archive, resume) -> None:
    create(archive, resume)
    with sqlite3.connect(home / "tailor.db") as conn:
        conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION + 1}")
    with pytest.raises(RuntimeError, match="restart"):
        archive.list()


# -- the date an email gives ----------------------------------------------------


@pytest.mark.parametrize(
    "values",
    [
        {"event_date": "2026-12-32"},
        {"event_date": "9 Dec"},
        {"event_time": "14:00"},  # a time needs its day
        {"event_date": "2026-12-09", "event_time": "2pm"},
        {"event_date": "2026-12-09", "event_time": "24:00"},
        {"status": "rejected", "event_date": "2026-12-09"},  # a rejection has no date to keep
    ],
)
def test_body_rejects_bad_dates(values: dict) -> None:
    with pytest.raises(ValidationError):
        body(**values)


def test_blank_time_means_all_day() -> None:
    made = body(event_date="2026-12-09", event_time=" ")
    assert (made.event_date, made.event_time) == ("2026-12-09", None)


def test_pending_shows_the_date(archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    suggestions.add(app_id, body(event_date="2026-12-09", event_time="14:30"))
    [pending] = suggestions.pending()
    assert (pending.event_date, pending.event_time) == ("2026-12-09", "14:30")


def test_no_date_by_default(archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    _, made = suggestions.add(app_id, body())
    assert (made.event_date, made.event_time) == (None, None)


@pytest.mark.parametrize(
    ("status", "kind"),
    [("assessment", "assessment"), ("interviewing", "interview"), ("offer", "offer_deadline")],
)
def test_accept_adds_the_milestone(archive, suggestions, resume, status: str, kind: str) -> None:
    app_id = create(archive, resume)
    _, made = suggestions.add(app_id, body(status=status, event_date="2026-12-09", event_time="14:30"))
    suggestions.accept(made.id)
    [event] = ApplicationEvents(archive).list_for(app_id)
    assert (event.kind, event.date, event.time) == (kind, "2026-12-09", "14:30")
    assert "email" in (event.notes or "")


def test_accept_without_a_date_adds_no_milestone(archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    _, made = suggestions.add(app_id, body())
    suggestions.accept(made.id)
    assert ApplicationEvents(archive).list_for(app_id) == []


def test_accept_keeps_a_milestone_you_already_have(archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    events = ApplicationEvents(archive)
    events.add(app_id, EventBody(kind="interview", date="2026-12-09", time="10:00", title="Onsite"))
    _, made = suggestions.add(app_id, body(event_date="2026-12-09", event_time="14:30"))
    suggestions.accept(made.id)
    [only] = events.list_for(app_id)
    assert (only.title, only.time) == ("Onsite", "10:00")


def test_stale_accept_adds_no_milestone(archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    _, made = suggestions.add(app_id, body(event_date="2026-12-09"))
    archive.set_status(app_id, "offer")
    with pytest.raises(SuggestionStale):
        suggestions.accept(made.id)
    assert ApplicationEvents(archive).list_for(app_id) == []


def test_version_7_database_gains_the_date_columns(home: Path, archive, suggestions, resume) -> None:
    app_id = create(archive, resume)
    with sqlite3.connect(home / "tailor.db") as conn:
        conn.execute("ALTER TABLE status_suggestions DROP COLUMN event_date")
        conn.execute("ALTER TABLE status_suggestions DROP COLUMN event_time")
        conn.execute("ALTER TABLE queue DROP COLUMN apply_status")
        conn.execute("ALTER TABLE queue DROP COLUMN apply_note")
        conn.execute("DROP TABLE application_generations")  # V11 tables, and their indexes and triggers
        conn.execute("DROP TABLE application_attempts")
        conn.execute("PRAGMA user_version = 7")
    outcome, made = suggestions.add(app_id, body(event_date="2026-12-09"))
    assert (outcome, made.event_date) == ("created", "2026-12-09")
