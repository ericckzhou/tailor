import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.core.config import Settings

PORT = 8417
UI = {"X-Tailor-Client": "ui"}


@pytest.fixture
def client(home) -> TestClient:
    app = create_app(Settings(home=home, port=PORT), compiler=None, extractor=None)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def test_health(client: TestClient) -> None:
    assert client.get("/api/health").json() == {"status": "ok"}


def test_profile_absent_initially(client: TestClient) -> None:
    assert client.get("/api/profile").json() == {"exists": False, "ai_import_available": False}


def test_preview_does_not_write(client: TestClient, sample_tex: str, home) -> None:
    response = client.post("/api/profile/import/preview", json={"tex": sample_tex}, headers=UI)
    assert response.status_code == 200
    body = response.json()
    assert body["summary"]["name"] == "Alex Example"
    assert body["summary"]["counts"] == {"experience": 2, "projects": 2, "bullets": 6, "skill_categories": 4}
    assert body["summary"]["experience_years"] > 4  # Jun 2022 - present, plus a 4-month job
    assert "reproduction" not in body
    assert client.get("/api/profile").json() == {"exists": False, "ai_import_available": False}
    assert not (home / "profile").exists()


def test_import_then_read(client: TestClient, sample_tex: str) -> None:
    response = client.post("/api/profile/import", json={"tex": sample_tex}, headers=UI)
    assert response.status_code == 201
    profile = client.get("/api/profile").json()
    assert profile["exists"] is True
    assert profile["summary"]["name"] == "Alex Example"
    assert len(profile["profile_version"]) == 16
    assert profile["pdf_filename"] == "Alex-Example-Resume.pdf"


def test_import_refuses_to_overwrite_without_flag(client: TestClient, sample_tex: str) -> None:
    assert client.post("/api/profile/import", json={"tex": sample_tex}, headers=UI).status_code == 201
    assert client.post("/api/profile/import", json={"tex": sample_tex}, headers=UI).status_code == 409
    again = client.post("/api/profile/import", json={"tex": sample_tex, "overwrite": True}, headers=UI)
    assert again.status_code == 201


def test_import_rejects_invalid_tex_with_reason(client: TestClient) -> None:
    response = client.post("/api/profile/import/preview", json={"tex": "\\documentclass{article}"}, headers=UI)
    assert response.status_code == 422
    assert "document" in response.json()["detail"].lower()


def test_import_rejects_missing_field(client: TestClient) -> None:
    assert client.post("/api/profile/import", json={}, headers=UI).status_code == 422


def test_rendered_tex(client: TestClient, sample_tex: str) -> None:
    client.post("/api/profile/import", json={"tex": sample_tex}, headers=UI)
    rendered = client.get("/api/profile/rendered.tex")
    assert rendered.status_code == 200
    assert rendered.headers["content-type"].startswith("text/plain")
    assert "Alex Example" in rendered.text


def test_verify_endpoint_is_gone(client: TestClient, sample_tex: str) -> None:
    client.post("/api/profile/import", json={"tex": sample_tex}, headers=UI)
    assert client.get("/api/profile/verify").status_code == 404


def test_rendered_tex_without_profile_is_404(client: TestClient) -> None:
    assert client.get("/api/profile/rendered.tex").status_code == 404


def test_bullets_endpoint_lists_bank(client: TestClient, sample_tex: str) -> None:
    client.post("/api/profile/import", json={"tex": sample_tex}, headers=UI)
    entries = client.get("/api/profile/bullets").json()["entries"]
    assert [e["id"] for e in entries] == [
        "exp.acme-analytics",
        "exp.widget-co",
        "proj.notebook",
        "proj.trail-planner",
    ]
    first = entries[0]["bullets"][0]
    assert first["id"] == "b.acme-analytics.1"
    assert first["approved"] is True
    assert first["text"].startswith("Cut report generation time")
    assert {c["kind"] for c in first["claims"]} == {"metric", "tech", "scope"}
