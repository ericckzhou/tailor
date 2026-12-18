from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.latex.importer import import_resume
from app.main import create_app
from app.preferences.store import PREFERENCES_FILE, Preferences, PreferencesStore
from app.profile.store import ProfileStore

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
TODAY = date(2026, 12, 1)


def make_client(home) -> TestClient:
    app = create_app(Settings(home=home, port=PORT), compiler=lambda tex: b"%PDF-1.5 fake")
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


@pytest.fixture
def client(home, sample_tex: str) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    return make_client(home)


def apply(client: TestClient, on: str, role: str = "SWE") -> dict:
    return client.post("/api/applications", json={"company": "Acme", "role": role, "date": on}, headers=UI).json()


# -- store ---------------------------------------------------------------------


def test_defaults_to_off_when_nothing_is_saved(home) -> None:
    assert PreferencesStore(home).load() == Preferences()
    assert Preferences().auto_reject_days is None


def test_saves_and_loads(home) -> None:
    PreferencesStore(home).save(Preferences(auto_reject_days=30))
    assert PreferencesStore(home).load().auto_reject_days == 30


def test_unreadable_file_falls_back_to_defaults(home) -> None:
    (home / PREFERENCES_FILE).write_text("{not json", encoding="utf-8")
    assert PreferencesStore(home).load() == Preferences()


@pytest.mark.parametrize("days", [0, -1, 366])
def test_rejects_out_of_range_days(days: int) -> None:
    with pytest.raises(ValueError):
        Preferences(auto_reject_days=days)


# -- archive -------------------------------------------------------------------


def test_expire_marks_old_applied_ones_rejected(client: TestClient, home) -> None:
    old = apply(client, "2026-10-01", "Old")
    edge = apply(client, "2026-11-01", "Edge")  # exactly 30 days before TODAY
    fresh = apply(client, "2026-11-20", "Fresh")
    archive = client.app.state.applications

    assert archive.expire(30, today=TODAY) == 2
    status = {a.id: a.status for a in archive.list()}
    assert status == {old["id"]: "rejected", edge["id"]: "rejected", fresh["id"]: "applied"}


def test_expire_leaves_hand_set_statuses_alone(client: TestClient) -> None:
    interviewing = apply(client, "2026-10-01", "Interviewing")
    reset = apply(client, "2026-10-01", "Reset")
    archive = client.app.state.applications
    assessment = apply(client, "2026-10-01", "Assessment")
    archive.set_status(interviewing["id"], "interviewing")
    archive.set_status(assessment["id"], "assessment")
    archive.set_status(reset["id"], "applied")  # put back to applied by hand: the user's call

    assert archive.expire(30, today=TODAY) == 0
    assert {a.status for a in archive.list()} == {"interviewing", "assessment", "applied"}


def test_expire_with_no_database_does_nothing(home) -> None:
    from app.export.archive import ApplicationArchive

    assert ApplicationArchive(home).expire(30, today=TODAY) == 0
    assert not (home / "tailor.db").exists()


# -- API -----------------------------------------------------------------------


def test_get_and_put_preferences(client: TestClient, home) -> None:
    assert client.get("/api/preferences").json() == {"auto_reject_days": None, "prep_letters": False, "pal_suggestions": False}
    response = client.put("/api/preferences", json={"auto_reject_days": 45}, headers=UI)
    assert response.status_code == 200
    assert response.json() == {"auto_reject_days": 45, "prep_letters": False, "pal_suggestions": False}
    assert PreferencesStore(home).load().auto_reject_days == 45


def test_put_rejects_bad_values(client: TestClient) -> None:
    for bad in (0, 400, "soon", 1.5):
        assert client.put("/api/preferences", json={"auto_reject_days": bad}, headers=UI).status_code == 422
    assert client.put("/api/preferences", json={"other": 1}, headers=UI).status_code == 422


def test_listing_applies_the_setting(client: TestClient, home) -> None:
    long_ago = apply(client, "2020-01-01")
    assert client.get("/api/applications").json()["applications"][0]["status"] == "applied"

    client.put("/api/preferences", json={"auto_reject_days": 30}, headers=UI)
    listed = client.get("/api/applications").json()["applications"]
    assert [(a["id"], a["status"]) for a in listed] == [(long_ago["id"], "rejected")]


def test_turning_it_off_stops_further_rejections(client: TestClient) -> None:
    client.put("/api/preferences", json={"auto_reject_days": None}, headers=UI)
    apply(client, "2020-01-01")
    assert client.get("/api/applications").json()["applications"][0]["status"] == "applied"
