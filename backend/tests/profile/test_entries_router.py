import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore

PORT = 8417
UI = {"X-Tailor-Client": "ui"}


@pytest.fixture
def client(home, sample_tex: str) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, port=PORT), compiler=None)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def version(client: TestClient) -> str:
    return client.get("/api/profile").json()["profile_version"]


def test_bank_lists_entry_details(client: TestClient) -> None:
    entries = client.get("/api/profile/bullets").json()["entries"]
    exp = next(e for e in entries if e["kind"] == "experience")
    proj = next(e for e in entries if e["kind"] == "project")
    assert set(exp["dates"]) == {"start", "end"} and exp["location"]
    assert isinstance(proj["tech"], list)


def test_add_project_with_bullets(client: TestClient) -> None:
    response = client.post(
        "/api/profile/entries/projects",
        json={
            "profile_version": version(client),
            "name": "Tracker",
            "url": "https://example.com/tracker",
            "tech": ["Python", "Redis"],
            "start": "2026-01",
            "end": "present",
            "bullets": ["Built a Redis cache that cut latency by 40%."],
        },
        headers=UI,
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["created_id"] == "proj.tracker"
    assert body["profile_version"] == version(client)
    project = next(e for e in body["entries"] if e["id"] == "proj.tracker")
    assert project["bullets"][0]["variants"][0]["approved_by"] == "user"
    assert client.get("/api/profile").json()["summary"]["counts"]["projects"] >= 1


def test_add_experience_then_bullet_then_remove(client: TestClient) -> None:
    created = client.post(
        "/api/profile/entries/experience",
        json={"profile_version": version(client), "title": "Engineer", "company": "Newco",
              "location": "Remote", "start": "2030-01", "end": "present", "bullets": []},
        headers=UI,
    )
    assert created.status_code == 201, created.text
    entry_id = created.json()["created_id"]

    bullet = client.post(
        f"/api/profile/entries/{entry_id}/bullets",
        json={"profile_version": version(client), "text": "Shipped features in Python."},
        headers=UI,
    )
    assert bullet.status_code == 201
    bullet_id = bullet.json()["created_id"]

    removed = client.post(f"/api/profile/bullets/{bullet_id}/remove", json={"profile_version": version(client)}, headers=UI)
    assert removed.status_code == 200
    entry = next(e for e in removed.json()["entries"] if e["id"] == entry_id)
    assert entry["bullets"] == []

    gone = client.post(f"/api/profile/entries/{entry_id}/remove", json={"profile_version": version(client)}, headers=UI)
    assert all(e["id"] != entry_id for e in gone.json()["entries"])


def test_errors(client: TestClient) -> None:
    v = version(client)
    stale = client.post(
        "/api/profile/entries/experience",
        json={"profile_version": "0" * 16, "title": "a", "company": "b", "location": "c", "start": "2020-01", "end": "present"},
        headers=UI,
    )
    assert stale.status_code == 409
    backwards = client.post(
        "/api/profile/entries/experience",
        json={"profile_version": v, "title": "a", "company": "b", "location": "c", "start": "2020-05", "end": "2020-01"},
        headers=UI,
    )
    assert backwards.status_code == 422
    blank = client.post(
        "/api/profile/entries/projects",
        json={"profile_version": v, "name": "  ", "start": "2020-01", "end": "present"},
        headers=UI,
    )
    assert blank.status_code == 422
    missing = client.post("/api/profile/entries/proj.none/remove", json={"profile_version": v}, headers=UI)
    assert missing.status_code == 404
