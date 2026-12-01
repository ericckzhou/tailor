import sqlite3
from datetime import date
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.export.archive import ApplicationArchive, ApplicationNotFound, ApplicationRequest
from app.export.events import ApplicationEvents, EventBody, EventNotFound
from app.export.store import SCHEMA_VERSION
from app.latex.importer import import_resume
from app.models.resume import Resume

FAKE_PDF = b"%PDF-1.5 fake"


@pytest.fixture
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


@pytest.fixture
def archive(home: Path) -> ApplicationArchive:
    return ApplicationArchive(home)


@pytest.fixture
def events(archive: ApplicationArchive) -> ApplicationEvents:
    return ApplicationEvents(archive)


def create(archive: ApplicationArchive, resume: Resume, company: str = "Acme", on: date = date(2026, 11, 30)) -> str:
    return archive.create(resume, ApplicationRequest(company=company, role="SWE", on=on), lambda tex: FAKE_PDF).id


def body(**overrides) -> EventBody:
    values = {"kind": "interview", "date": "2026-12-10"}
    values.update(overrides)
    return EventBody.model_validate(values)


# -- validation ----------------------------------------------------------------


@pytest.mark.parametrize(
    "values",
    [
        {"kind": "party", "date": "2026-12-10"},
        {"kind": "interview", "date": "2026-13-01"},
        {"kind": "interview", "date": "10/12/2026"},
        {"kind": "interview", "date": "2026-12-10", "time": "24:00"},
        {"kind": "interview", "date": "2026-12-10", "time": "9:00"},
        {"kind": "interview", "date": "２０２６-12-10"},
        {"kind": "interview", "date": "2026-12-10", "time": "１０:00"},
        {"kind": "interview", "date": "2026-12-10", "title": "two\nlines"},
        {"kind": "interview", "date": "2026-12-10", "title": "x" * 201},
        {"kind": "interview", "date": "2026-12-10", "notes": "x" * 4001},
        {"kind": "interview", "date": "2026-12-10", "extra": 1},
    ],
)
def test_event_body_rejects_bad_input(values: dict) -> None:
    with pytest.raises(ValidationError):
        EventBody.model_validate(values)


def test_event_body_blank_title_and_notes_become_none() -> None:
    parsed = body(title="   ", notes="  ", time=None)
    assert (parsed.title, parsed.notes, parsed.time) == (None, None, None)


def test_event_body_keeps_multiline_notes() -> None:
    assert body(notes="Bring ID\nRoom 4").notes == "Bring ID\nRoom 4"


# -- storage -------------------------------------------------------------------


def test_schema_has_events_and_tracking_url(home: Path, archive: ApplicationArchive, resume: Resume) -> None:
    create(archive, resume)
    with sqlite3.connect(home / "tailor.db") as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION == 3
        columns = {row[1] for row in conn.execute("PRAGMA table_info(applications)")}
        assert "tracking_url" in columns
        assert conn.execute("SELECT count(*) FROM application_events").fetchone()[0] == 0
    conn.close()


def test_add_and_list_events_in_date_order(archive, events, resume) -> None:
    app_id = create(archive, resume)
    late = events.add(app_id, body(date="2026-12-12", time="14:30", title="Onsite"))
    all_day = events.add(app_id, body(kind="offer_deadline", date="2026-12-11"))
    timed = events.add(app_id, body(date="2026-12-11", time="09:00"))

    assert late.application_id == app_id
    assert late.kind == "interview"
    assert (late.date, late.time, late.title) == ("2026-12-12", "14:30", "Onsite")
    assert late.created_at and late.updated_at is None
    # All-day first within a day, then by time.
    assert [e.id for e in events.list_for(app_id)] == [all_day.id, timed.id, late.id]


def test_update_event(archive, events, resume) -> None:
    app_id = create(archive, resume)
    event = events.add(app_id, body(title="Phone screen"))
    updated = events.update(app_id, event.id, body(kind="assessment", date="2026-12-15", time="10:00", notes="HackerRank"))
    assert updated.id == event.id
    assert (updated.kind, updated.date, updated.time, updated.title, updated.notes) == (
        "assessment", "2026-12-15", "10:00", None, "HackerRank",
    )  # fmt: skip
    assert updated.updated_at is not None
    assert events.list_for(app_id) == [updated]


def test_remove_event(archive, events, resume) -> None:
    app_id = create(archive, resume)
    keep = events.add(app_id, body())
    drop = events.add(app_id, body(date="2026-12-20"))
    events.remove(app_id, drop.id)
    assert events.list_for(app_id) == [keep]
    with pytest.raises(EventNotFound):
        events.remove(app_id, drop.id)


def test_events_belong_to_their_application(archive, events, resume) -> None:
    first = create(archive, resume, company="Acme")
    second = create(archive, resume, company="Globex")
    event = events.add(first, body())
    assert events.list_for(second) == []
    with pytest.raises(EventNotFound):
        events.update(second, event.id, body())
    with pytest.raises(EventNotFound):
        events.remove(second, event.id)


def test_unknown_application(events) -> None:
    for call in (
        lambda: events.list_for("2026-01-01_nope_nope"),
        lambda: events.add("2026-01-01_nope_nope", body()),
        lambda: events.add("../etc", body()),
    ):
        with pytest.raises(ApplicationNotFound):
            call()


def test_events_survive_remove_and_restore(archive, events, resume) -> None:
    app_id = create(archive, resume)
    event = events.add(app_id, body())
    archive.remove(app_id)
    with pytest.raises(ApplicationNotFound):
        events.list_for(app_id)
    assert events.between("2026-12-01", "2026-12-31") == []

    # The id is taken again by a new application; the restored one keeps its own events.
    newcomer = create(archive, resume)
    assert newcomer == app_id
    assert events.list_for(newcomer) == []
    restored = archive.restore(app_id).id
    assert restored == f"{app_id}-2"
    [moved] = events.list_for(restored)
    assert moved.id == event.id
    assert moved.application_id == restored


def test_between_spans_applications_and_carries_their_details(archive, events, resume) -> None:
    acme = create(archive, resume, company="Acme")
    globex = create(archive, resume, company="Globex")
    archive.set_status(globex, "interviewing")
    events.add(acme, body(date="2026-11-30"))  # before the range
    inside_a = events.add(acme, body(date="2026-12-01", kind="assessment"))
    inside_b = events.add(globex, body(date="2026-12-31", time="08:00"))
    events.add(globex, body(date="2027-01-01"))  # after the range

    found = events.between("2026-12-01", "2026-12-31")
    assert [e.id for e in found] == [inside_a.id, inside_b.id]
    assert (found[0].company, found[0].role, found[0].status) == ("Acme", "SWE", "applied")
    assert (found[1].application_id, found[1].company, found[1].status) == (globex, "Globex", "interviewing")


def test_between_without_a_database(home: Path) -> None:
    events = ApplicationEvents(ApplicationArchive(home))
    assert events.between("2026-12-01", "2026-12-31") == []
    assert not (home / "tailor.db").exists()


# -- tracking link -------------------------------------------------------------


def test_set_and_clear_tracking_url(archive, resume) -> None:
    app_id = create(archive, resume)
    assert archive.get(app_id).tracking_url is None
    record = archive.set_tracking_url(app_id, "https://careers.example.com/status/1")
    assert record.tracking_url == "https://careers.example.com/status/1"
    assert archive.get(app_id).tracking_url == "https://careers.example.com/status/1"
    assert archive.set_tracking_url(app_id, None).tracking_url is None


def test_tracking_url_on_unknown_application(archive) -> None:
    with pytest.raises(ApplicationNotFound):
        archive.set_tracking_url("2026-01-01_nope_nope", None)


def test_version_2_database_gains_tracking_and_events(home: Path, resume: Resume) -> None:
    from app.export.store import _SCHEMA, _V2

    with sqlite3.connect(home / "tailor.db") as conn:
        for statement in [*filter(str.strip, _SCHEMA.split(";")), *_V2]:
            conn.execute(statement)
        conn.execute(
            "INSERT INTO applications (id, date, company, role, created_at, profile_version, pdf_filename,"
            " pdf_title, pdf_sha256) VALUES ('2026-11-01_old_swe', '2026-11-01', 'Old', 'SWE', 'x', 'v',"
            " 'A-Resume.pdf', 't', 's')"
        )
        conn.execute("PRAGMA user_version = 2")
    conn.close()

    archive = ApplicationArchive(home)
    [old] = archive.list()
    assert old.tracking_url is None
    event = ApplicationEvents(archive).add(old.id, body())
    assert event.application_id == old.id
