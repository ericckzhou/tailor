"""The submission fact is separate from generating documents or opening a tab."""

import sqlite3
from contextlib import closing

from fastapi.testclient import TestClient
import pytest

from app.core.config import Settings
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore

ROOT = "/api/application-attempts"
UI = {"X-Tailor-Client": "ui", "Origin": "http://127.0.0.1:8417"}
JOB = {"company": "Example", "role": "Analyst", "job_url": "https://jobs.lever.co/example/abc", "posting": "Python and SQL"}


@pytest.fixture
def client(home, sample_tex):
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, port=8417), compiler=lambda tex: b"%PDF-1.5 stage", rewriter=None)
    return TestClient(app, base_url=UI["Origin"])


def test_stage_does_not_archive(client, home):
    staged = client.post(ROOT, json=JOB, headers=UI)
    assert staged.status_code == 201, staged.text
    body = staged.json()
    assert body["state"] == "staged"
    assert client.get("/api/applications").json() == {"applications": []}
    assert not (home / "applications").exists()
    assert client.post(f"{ROOT}/{body['id']}/finalize", json={}, headers=UI).status_code == 409

    with closing(sqlite3.connect(home / "tailor.db")) as conn:
        assert conn.execute("SELECT COUNT(*) FROM applications").fetchone()[0] == 0


def queued(client) -> str:
    return client.post("/api/queue", json={"posting": JOB["posting"], "company": "Example", "role": "Analyst"}, headers=UI).json()["id"]


def apply_status(home, queue_id: str) -> str | None:
    with closing(sqlite3.connect(home / "tailor.db")) as conn:
        return conn.execute("SELECT apply_status FROM queue WHERE id = ?", (queue_id,)).fetchone()[0]


def test_recording_an_application_marks_the_queue_item_applied(client, home):
    queue_id = queued(client)
    created = client.post("/api/applications", json={**JOB, "queue_id": queue_id}, headers=UI)
    assert created.status_code == 201, created.text
    item = client.get(f"/api/queue/{queue_id}", headers=UI).json()
    assert item["application_id"] == created.json()["id"] and item["applied_at"]
    assert apply_status(home, queue_id) == "applied"


def test_recording_is_refused_while_an_attempt_holds_the_job(client):
    staged = client.post(ROOT, json=JOB, headers=UI)
    assert staged.status_code == 201, staged.text
    refused = client.post("/api/applications", json=JOB, headers=UI)
    assert refused.status_code == 409 and staged.json()["id"] in refused.json()["detail"]
    assert client.get("/api/applications").json() == {"applications": []}


def test_recording_is_refused_while_an_attempt_holds_the_queue_item(client):
    queue_id = queued(client)
    assert client.post(ROOT, json={**JOB, "queue_id": queue_id}, headers=UI).status_code == 201
    other = {**JOB, "job_url": "https://jobs.lever.co/example/other", "queue_id": queue_id}
    assert client.post("/api/applications", json=other, headers=UI).status_code == 409


def test_recording_is_allowed_once_the_attempt_is_cancelled(client):
    staged = client.post(ROOT, json=JOB, headers=UI).json()
    cancel = {"decision": "cancelled", "generation": staged["generation"], "manifest_sha256": staged["manifest_sha256"]}
    assert client.post(f"{ROOT}/{staged['id']}/resolve", json=cancel, headers=UI).status_code == 200
    assert client.post("/api/applications", json=JOB, headers=UI).status_code == 201
