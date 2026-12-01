import json

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.rewrite.choice import CHOICE_FILE, AiChoice, ChoiceUnavailable, initial_choice, load_saved
from app.rewrite.local import LocalRewriter

PORT = 8417
UI = {"X-Tailor-Client": "ui"}


class Fake:
    def __init__(self, model: str, up: bool = True) -> None:
        self.model = model
        self.up = up

    def probe(self) -> bool:
        return self.up

    def propose(self, request):  # pragma: no cover - not used here
        return ()

    def structured(self, system, user, tool):  # pragma: no cover - not used here
        return {}


class NoProbe:
    model = "claude-x"


def test_initial_choice_order() -> None:
    claude, local = NoProbe(), Fake("llama")
    assert initial_choice("auto", None, claude, local) == "claude"
    assert initial_choice("local", None, claude, local) == "local"
    assert initial_choice("auto", "local", claude, local) == "local"
    assert initial_choice("auto", "claude", None, local) == "local"  # saved choice no longer configured
    assert initial_choice("auto", None, None, None) is None


def test_status_and_select(tmp_path) -> None:
    local = Fake("llama3.1:8b", up=False)
    ai = AiChoice(NoProbe(), local, "claude", home=tmp_path)
    status = ai.status()
    assert status["provider"] == "claude" and status["available"] and status["model"] == "claude-x"
    assert status["providers"] == [
        {"id": "claude", "label": "Claude", "available": True, "model": "claude-x"},
        {"id": "local", "label": "Local", "available": False, "model": None},
    ]
    with pytest.raises(ChoiceUnavailable, match="no local model"):
        ai.select("local")
    assert ai.active == "claude"
    assert not (tmp_path / CHOICE_FILE).exists()

    local.up = True
    ai.select("local")
    assert ai.current() is local
    assert load_saved(tmp_path) == "local"


def test_unconfigured_backends() -> None:
    ai = AiChoice(None, None, "claude")
    assert ai.active is None and ai.current() is None
    assert ai.status()["available"] is False
    with pytest.raises(ChoiceUnavailable, match="Claude is not available"):
        ai.select("claude")
    with pytest.raises(ChoiceUnavailable, match="turned off"):
        ai.select("local")


def test_load_saved_ignores_bad_files(tmp_path) -> None:
    assert load_saved(None) is None
    assert load_saved(tmp_path) is None
    (tmp_path / CHOICE_FILE).write_text("{bad", encoding="utf-8")
    assert load_saved(tmp_path) is None
    (tmp_path / CHOICE_FILE).write_text(json.dumps({"provider": "gpt"}), encoding="utf-8")
    assert load_saved(tmp_path) is None


def _client(home, claude, local) -> TestClient:
    app = create_app(Settings(home=home, port=PORT), compiler=None, rewriter=claude, local=local)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def test_switch_endpoint_and_persistence(home) -> None:
    client = _client(home, NoProbe(), Fake("llama3.1:8b"))
    assert client.get("/api/rewrite/status").json()["provider"] == "claude"

    response = client.put("/api/rewrite/provider", json={"provider": "local"}, headers=UI)
    assert response.status_code == 200
    assert (response.json()["provider"], response.json()["model"]) == ("local", "llama3.1:8b")

    # A restart keeps the choice.
    assert _client(home, NoProbe(), Fake("llama3.1:8b")).get("/api/rewrite/status").json()["provider"] == "local"


def test_switch_endpoint_errors(home) -> None:
    client = _client(home, None, Fake("llama", up=False))
    assert client.put("/api/rewrite/provider", json={"provider": "local"}, headers=UI).status_code == 503
    assert client.put("/api/rewrite/provider", json={"provider": "claude"}, headers=UI).status_code == 503
    assert client.put("/api/rewrite/provider", json={"provider": "gpt"}, headers=UI).status_code == 422
    # State changes need the UI header, like every other write.
    assert client.put("/api/rewrite/provider", json={"provider": "local"}).status_code == 403


def test_suggest_uses_the_chosen_backend_errors(home) -> None:
    client = _client(home, None, None)
    assert client.post("/api/rewrite/suggest", json={"bullet_id": "b.x.1"}, headers=UI).status_code == 503


def test_default_wiring(home, monkeypatch) -> None:
    monkeypatch.setattr("app.main.find_rewriter", lambda provider, model: None)
    ai = create_app(Settings(home=home, port=PORT), compiler=None).state.ai
    assert ai.active == "local"
    assert isinstance(ai.current(), LocalRewriter)

    off = create_app(Settings(home=home, port=PORT, ai_provider="off"), compiler=None).state.ai
    assert off.current() is None

    injected = create_app(Settings(home=home, port=PORT), compiler=None, rewriter=NoProbe()).state.ai
    assert injected.status()["providers"][1]["available"] is False  # no real local server is configured
