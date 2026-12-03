"""tailor-mcp: the two tools pal calls, and the Settings switch that lets it in."""

import asyncio
import json
from datetime import date
from pathlib import Path

import pytest

from app.export.archive import ApplicationArchive, ApplicationRequest
from app.latex.importer import import_resume
from app.palbridge.server import build_server
from app.palbridge.tools import PalBridge, PalOff
from app.preferences.store import Preferences, PreferencesStore
from app.suggestions.store import StatusSuggestions

FAKE_PDF = b"%PDF-1.5 fake"
EMAIL = {"reason": "Recruiter asked to book a first interview.", "message_id": "18c2f0a9b7d3e1f4", "email_date": "2026-12-01"}


@pytest.fixture
def archive(home: Path) -> ApplicationArchive:
    return ApplicationArchive(home)


@pytest.fixture
def app_id(archive: ApplicationArchive, sample_tex: str) -> str:
    resume = import_resume(sample_tex, approved_at="2026-11-30")
    return archive.create(
        resume,
        ApplicationRequest(company="Initech", role="Backend Developer", on=date(2026, 11, 30), job_url="https://jobs.example/1"),
        lambda tex: FAKE_PDF,
    ).id


def turn_on(home: Path, on: bool = True) -> None:
    PreferencesStore(home).save(Preferences(pal_suggestions=on))


# -- the switch ----------------------------------------------------------------


def test_off_by_default(home: Path, app_id: str) -> None:
    bridge = PalBridge(home)
    with pytest.raises(PalOff, match="Settings"):
        bridge.list_applications()
    with pytest.raises(PalOff):
        bridge.suggest_status(app_id, "interviewing", **EMAIL)
    assert StatusSuggestions(ApplicationArchive(home)).pending() == []


def test_switch_is_read_on_every_call(home: Path, app_id: str) -> None:
    bridge = PalBridge(home)
    turn_on(home)
    assert bridge.list_applications()["applications"]
    turn_on(home, False)
    with pytest.raises(PalOff):
        bridge.list_applications()


# -- list_applications ----------------------------------------------------------


def test_lists_what_pal_needs_and_nothing_more(home: Path, app_id: str) -> None:
    turn_on(home)
    [item] = PalBridge(home).list_applications()["applications"]
    assert item == {
        "id": app_id,
        "company": "Initech",
        "role": "Backend Developer",
        "date": "2026-11-30",
        "status": "applied",
        "job_url": "https://jobs.example/1",
    }


def test_since_leaves_out_older_applications(home: Path, app_id: str) -> None:
    turn_on(home)
    assert PalBridge(home).list_applications(since="2026-12-01") == {"applications": []}
    assert len(PalBridge(home).list_applications(since="2026-11-30")["applications"]) == 1
    with pytest.raises(ValueError):
        PalBridge(home).list_applications(since="yesterday")


def test_deleted_applications_are_not_listed(home: Path, archive: ApplicationArchive, app_id: str) -> None:
    turn_on(home)
    archive.remove(app_id)
    assert PalBridge(home).list_applications() == {"applications": []}


def test_empty_without_creating_the_database(home: Path) -> None:
    turn_on(home)
    assert PalBridge(home).list_applications() == {"applications": []}
    assert not (home / "tailor.db").exists()


# -- suggest_status -------------------------------------------------------------


def test_suggest_records_a_pending_suggestion_only(home: Path, archive: ApplicationArchive, app_id: str) -> None:
    turn_on(home)
    assert PalBridge(home).suggest_status(app_id, "interviewing", **EMAIL) == {"outcome": "created"}
    assert archive.get(app_id).status == "applied"
    [pending] = StatusSuggestions(archive).pending()
    assert pending.status == "interviewing"


def test_suggest_twice_is_a_duplicate(home: Path, app_id: str) -> None:
    turn_on(home)
    bridge = PalBridge(home)
    bridge.suggest_status(app_id, "interviewing", **EMAIL)
    assert bridge.suggest_status(app_id, "interviewing", **EMAIL) == {"outcome": "duplicate"}


def test_suggest_backwards_is_not_kept(home: Path, archive: ApplicationArchive, app_id: str) -> None:
    turn_on(home)
    archive.set_status(app_id, "offer")
    assert PalBridge(home).suggest_status(app_id, "assessment", **EMAIL) == {"outcome": "not_forward"}


@pytest.mark.parametrize(
    ("status", "overrides"),
    [
        ("withdrawn", {}),
        ("applied", {}),
        ("interviewing", {"reason": "two\nlines"}),
        ("interviewing", {"message_id": "../x"}),
        ("interviewing", {"email_date": "1 Dec"}),
    ],
)
def test_suggest_refuses_bad_values(home: Path, app_id: str, status: str, overrides: dict) -> None:
    turn_on(home)
    with pytest.raises(ValueError):
        PalBridge(home).suggest_status(app_id, status, **{**EMAIL, **overrides})


def test_suggest_for_unknown_application(home: Path, app_id: str) -> None:
    turn_on(home)
    with pytest.raises(LookupError, match="no application"):
        PalBridge(home).suggest_status("2026-11-30_nobody_x", "interviewing", **EMAIL)


def test_suggest_carries_the_date_the_email_gives(home: Path, archive: ApplicationArchive, app_id: str) -> None:
    turn_on(home)
    bridge = PalBridge(home)
    assert bridge.suggest_status(app_id, "interviewing", **EMAIL, event_date="2026-12-09", event_time="14:30") == {
        "outcome": "created"
    }
    [pending] = StatusSuggestions(archive).pending()
    assert (pending.event_date, pending.event_time) == ("2026-12-09", "14:30")


def test_suggest_refuses_a_date_on_a_rejection(home: Path, app_id: str) -> None:
    turn_on(home)
    with pytest.raises(ValueError, match="event_date"):
        PalBridge(home).suggest_status(app_id, "rejected", **EMAIL, event_date="2026-12-09")


# -- over MCP -------------------------------------------------------------------


def _call(server, name: str, arguments: dict):
    return asyncio.run(server.call_tool(name, arguments))


def _payload(result) -> dict:
    blocks = result[0] if isinstance(result, tuple) else result
    return json.loads(blocks[0].text)


def test_server_has_exactly_the_two_tools(home: Path) -> None:
    tools = asyncio.run(build_server(home).list_tools())
    assert sorted(t.name for t in tools) == ["list_applications", "suggest_status"]


def test_tools_over_mcp(home: Path, app_id: str) -> None:
    turn_on(home)
    server = build_server(home)
    listed = _payload(_call(server, "list_applications", {}))
    assert listed["applications"][0]["id"] == app_id
    made = _payload(_call(server, "suggest_status", {"application_id": app_id, "status": "rejected", **EMAIL}))
    assert made == {"outcome": "created"}


def test_date_over_mcp(home: Path, archive: ApplicationArchive, app_id: str) -> None:
    turn_on(home)
    arguments = {"application_id": app_id, "status": "assessment", **EMAIL, "event_date": "2026-12-09"}
    assert _payload(_call(build_server(home), "suggest_status", arguments)) == {"outcome": "created"}
    [pending] = StatusSuggestions(archive).pending()
    assert (pending.event_date, pending.event_time) == ("2026-12-09", None)


def test_off_is_an_error_over_mcp(home: Path) -> None:
    from mcp.server.fastmcp.exceptions import ToolError

    with pytest.raises(ToolError, match="Settings"):
        _call(build_server(home), "list_applications", {})
