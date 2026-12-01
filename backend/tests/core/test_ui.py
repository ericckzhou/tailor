from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app

PORT = 8417


def _client(home: Path, ui_dir: Path | None) -> TestClient:
    app = create_app(Settings(home=home, port=PORT, ui_dir=ui_dir), compiler=None, rewriter=None)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def test_serves_built_ui_with_csp(home: Path, tmp_path: Path) -> None:
    ui = tmp_path / "dist"
    (ui / "assets").mkdir(parents=True)
    (ui / "index.html").write_text("<!doctype html><title>tailor</title>", encoding="utf-8")
    (ui / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")
    client = _client(home, ui)

    page = client.get("/")
    assert page.status_code == 200 and "<title>tailor</title>" in page.text
    assert "script-src 'self'" in page.headers["content-security-policy"]
    assert page.headers["x-frame-options"] == "DENY"
    assert client.get("/assets/app.js").status_code == 200
    assert client.get("/api/health").json() == {"status": "ok"}
    assert client.get("/../private/profile/resume.yml").status_code == 404


def test_ui_is_optional(home: Path, tmp_path: Path) -> None:
    assert _client(home, None).get("/").status_code == 404
    assert _client(home, tmp_path / "missing").get("/").status_code == 404


def test_ui_is_still_guarded(home: Path, tmp_path: Path) -> None:
    ui = tmp_path / "dist"
    ui.mkdir()
    (ui / "index.html").write_text("ok", encoding="utf-8")
    app = create_app(Settings(home=home, port=PORT, ui_dir=ui), compiler=None, rewriter=None)
    rebound = TestClient(app, base_url="http://evil.example:8417")
    assert rebound.get("/").status_code == 400


def test_ui_dir_from_env(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setenv("TAILOR_UI_DIR", str(tmp_path))
    assert Settings.from_env().ui_dir == tmp_path.resolve()
