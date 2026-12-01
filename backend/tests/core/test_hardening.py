from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import DEFAULT_PORT, Settings
from app.core.security import GuardPolicy, check_request
from app.main import create_app
from app.profile.store import ProfileStore

PORT = 8417
UI = {"X-Tailor-Client": "ui"}


@pytest.fixture
def client(home) -> TestClient:
    return TestClient(create_app(Settings(home=home, port=PORT), compiler=None), base_url=f"http://127.0.0.1:{PORT}")


def test_cross_site_fetch_metadata_is_rejected() -> None:
    policy = GuardPolicy.for_port(PORT, dev=False)
    rejection = check_request(policy, "GET", {"host": f"127.0.0.1:{PORT}", "sec-fetch-site": "cross-site"})
    assert rejection.status == 403


def test_non_numeric_content_length_is_rejected() -> None:
    policy = GuardPolicy.for_port(PORT, dev=False)
    rejection = check_request(policy, "GET", {"host": f"127.0.0.1:{PORT}", "content-length": "-1"})
    assert rejection.status == 400


def test_streamed_body_over_limit_is_rejected(client: TestClient) -> None:
    def chunks():
        for _ in range(3):
            yield b" " * 600_000

    response = client.post(
        "/api/profile/import/preview",
        content=chunks(),
        headers={**UI, "Content-Type": "application/json"},
    )
    assert response.status_code == 413


def test_security_headers_are_set(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["cache-control"] == "no-store"


def test_corrupt_profile_reports_error_instead_of_resetting(client: TestClient, home: Path) -> None:
    store = ProfileStore(home)
    store.resume_path.parent.mkdir(parents=True)
    store.resume_path.write_text("schema_version: 99\n", encoding="utf-8")
    response = client.get("/api/profile")
    assert response.status_code == 500
    assert "not a valid profile" in response.json()["detail"]
    assert store.resume_path.read_text(encoding="utf-8") == "schema_version: 99\n"


def test_settings_from_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("TAILOR_HOME", str(tmp_path))
    monkeypatch.setenv("TAILOR_PORT", "9001")
    monkeypatch.setenv("TAILOR_DEV", "true")
    settings = Settings.from_env()
    assert (settings.home, settings.port, settings.dev) == (tmp_path.resolve(), 9001, True)


def test_settings_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("TAILOR_HOME", "TAILOR_PORT", "TAILOR_DEV"):
        monkeypatch.delenv(name, raising=False)
    settings = Settings.from_env()
    assert settings.port == DEFAULT_PORT
    assert settings.home.name == "private"
    assert settings.dev is False


@pytest.mark.parametrize("value", ["abc", "0", "70000"])
def test_bad_port_is_rejected(monkeypatch: pytest.MonkeyPatch, value: str) -> None:
    monkeypatch.setenv("TAILOR_PORT", value)
    with pytest.raises(ValueError):
        Settings.from_env()
