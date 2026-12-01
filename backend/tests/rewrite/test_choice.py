import json

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.rewrite.choice import (
    CHOICE_FILE,
    AiChoice,
    ChoiceUnavailable,
    ModelUnavailable,
    initial_choice,
    load_saved,
    load_saved_models,
)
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


class Pickable:
    """A Claude-like backend that can ask a different model."""

    def __init__(self, model: str = "default-model") -> None:
        self.model = model

    def model_choices(self) -> tuple[str, ...]:
        return ("claude-opus-5-5", "claude-haiku-5-5")

    def with_model(self, model: str) -> "Pickable":
        return Pickable(model)

    def propose(self, request):  # pragma: no cover - not used here
        return ()

    def structured(self, system, user, tool):  # pragma: no cover - not used here
        return {}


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
        {"id": "claude", "label": "Claude", "available": True, "model": "claude-x",
         "models": [], "default_model": "claude-x", "model_override": None},
        {"id": "local", "label": "Local", "available": False, "model": None,
         "models": [], "default_model": None, "model_override": None},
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


def test_select_model_and_back_to_default(tmp_path) -> None:
    default = Pickable()
    ai = AiChoice(default, None, "claude", home=tmp_path)
    claude = ai.status()["providers"][0]
    assert claude["models"] == ["claude-opus-5-5", "claude-haiku-5-5"]
    assert (claude["default_model"], claude["model_override"]) == ("default-model", None)

    ai.select_model("claude", "claude-haiku-5-5")
    assert ai.current().model == "claude-haiku-5-5"
    assert ai.model_override("claude") == "claude-haiku-5-5"
    assert ai.status()["model"] == "claude-haiku-5-5"
    assert load_saved_models(tmp_path) == {"claude": "claude-haiku-5-5"}
    assert load_saved(tmp_path) == "claude"

    with pytest.raises(ModelUnavailable):
        ai.select_model("claude", "gpt-4")
    assert ai.current().model == "claude-haiku-5-5"

    # A restart applies the saved model.
    again = AiChoice(Pickable(), None, "claude", home=tmp_path, models=load_saved_models(tmp_path))
    assert again.current().model == "claude-haiku-5-5"

    ai.select_model("claude", None)
    assert ai.current() is default and ai.model_override("claude") is None
    assert load_saved_models(tmp_path) == {}


def test_select_model_errors() -> None:
    with pytest.raises(ChoiceUnavailable):
        AiChoice(None, None, None).select_model("claude", "claude-opus-5-5")
    with pytest.raises(ModelUnavailable):  # a backend without model choices
        AiChoice(NoProbe(), None, "claude").select_model("claude", "claude-opus-5-5")


def test_load_saved_models_ignores_bad_values(tmp_path) -> None:
    (tmp_path / CHOICE_FILE).write_text(
        json.dumps({"provider": "claude", "models": {"claude": "m", "local": "", "gpt": "x"}}), encoding="utf-8"
    )
    assert load_saved_models(tmp_path) == {"claude": "m"}
    (tmp_path / CHOICE_FILE).write_text(json.dumps({"models": ["m"]}), encoding="utf-8")
    assert load_saved_models(tmp_path) == {}


def test_model_endpoint(home) -> None:
    client = _client(home, Pickable(), None)
    response = client.put("/api/rewrite/model", json={"provider": "claude", "model": "claude-opus-5-5"}, headers=UI)
    assert response.status_code == 200 and response.json()["model"] == "claude-opus-5-5"
    assert _client(home, Pickable(), None).get("/api/rewrite/status").json()["model"] == "claude-opus-5-5"

    bad = client.put("/api/rewrite/model", json={"provider": "claude", "model": "gpt-4"}, headers=UI)
    assert bad.status_code == 400
    assert client.put("/api/rewrite/model", json={"provider": "local", "model": "x"}, headers=UI).status_code == 503
    assert client.put("/api/rewrite/model", json={"provider": "claude", "model": None}).status_code == 403
    reset = client.put("/api/rewrite/model", json={"provider": "claude", "model": None}, headers=UI)
    assert reset.json()["model"] == "default-model"
