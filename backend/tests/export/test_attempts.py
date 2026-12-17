"""The submission fact is separate from generating documents or opening a tab."""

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


def test_legacy_create_cannot_record_submission(client):
    assert client.post("/api/applications", json=JOB, headers=UI).status_code == 410
    assert client.get("/api/applications").json() == {"applications": []}
