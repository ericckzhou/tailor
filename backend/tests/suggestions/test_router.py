"""Status suggestion routes the UI uses: list, accept, dismiss. Nothing over HTTP can add one."""

from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.export.archive import ApplicationRequest
from app.latex.importer import import_resume
from app.main import create_app
from app.suggestions.store import StatusSuggestions, SuggestionBody

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
FAKE_PDF = b"%PDF-1.5 fake"


@pytest.fixture
def app(home):
    return create_app(Settings(home=home, port=PORT), compiler=lambda tex: FAKE_PDF, rewriter=None)


@pytest.fixture
def client(app) -> TestClient:
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


@pytest.fixture
def suggested(app, sample_tex: str) -> tuple[str, int]:
    archive = app.state.applications
    resume = import_resume(sample_tex, approved_at="2026-11-30")
    app_id = archive.create(
        resume, ApplicationRequest(company="Initech", role="SWE", on=date(2026, 11, 30)), lambda tex: FAKE_PDF
    ).id
    body = SuggestionBody(status="rejected", reason="Thanked you and moved on.", message_id="18c2f0a9b7d3e1f4",
                          email_date="2026-12-01")
    _, made = StatusSuggestions(archive).add(app_id, body)
    return app_id, made.id


def test_list(client, suggested) -> None:
    app_id, suggestion_id = suggested
    res = client.get("/api/suggestions", headers=UI)
    assert res.status_code == 200
    [item] = res.json()["suggestions"]
    assert item["id"] == suggestion_id
    assert item["application_id"] == app_id
    assert item["status"] == "rejected" and item["current_status"] == "applied"
    assert item["gmail_url"] == "https://mail.google.com/mail/u/0/#all/18c2f0a9b7d3e1f4"
    assert "message_id" not in item


def test_empty_list(client) -> None:
    assert client.get("/api/suggestions", headers=UI).json() == {"suggestions": []}


def test_accept(client, suggested) -> None:
    app_id, suggestion_id = suggested
    res = client.post(f"/api/suggestions/{suggestion_id}/accept", headers=UI, json={})
    assert res.status_code == 200
    assert res.json()["status"] == "rejected"
    assert client.get("/api/suggestions", headers=UI).json() == {"suggestions": []}
    assert client.post(f"/api/suggestions/{suggestion_id}/accept", headers=UI, json={}).status_code == 404


def test_dismiss(client, suggested) -> None:
    _, suggestion_id = suggested
    res = client.post(f"/api/suggestions/{suggestion_id}/dismiss", headers=UI, json={})
    assert (res.status_code, res.json()) == (200, {"dismissed": suggestion_id})
    assert client.get("/api/suggestions", headers=UI).json() == {"suggestions": []}
    assert client.post(f"/api/suggestions/{suggestion_id}/dismiss", headers=UI, json={}).status_code == 404


def test_stale_accept_is_a_conflict(app, client, suggested) -> None:
    app_id, suggestion_id = suggested
    app.state.applications.set_status(app_id, "rejected")
    assert client.post(f"/api/suggestions/{suggestion_id}/accept", headers=UI, json={}).status_code == 409


def test_needs_the_ui_header(client, suggested) -> None:
    _, suggestion_id = suggested
    assert client.post(f"/api/suggestions/{suggestion_id}/accept", json={}).status_code == 403
    assert client.post(f"/api/suggestions/{suggestion_id}/dismiss", json={}).status_code == 403


def test_no_route_adds_a_suggestion(client) -> None:
    res = client.post("/api/suggestions", headers=UI, json={})
    assert res.status_code in (404, 405)
