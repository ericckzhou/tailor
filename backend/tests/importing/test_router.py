from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.profile.store import ProfileStore
from app.rewrite.provider import RewriterError, RewriterTimeout

from .conftest import recorded

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
FAKE_PDF = b"%PDF-1.5 fake"


class RecordedClaude:
    """Answers with a recorded extraction, or raises; never calls Claude."""

    def __init__(self, answer: Any = None, error: Exception | None = None) -> None:
        self.answer, self.error = answer, error
        self.calls: list[str] = []

    def structured(self, system: str, user: str, tool: dict) -> Any:
        self.calls.append(user)
        if self.error:
            raise self.error
        return self.answer


def _client(home: Path, extractor: Any) -> TestClient:
    app = create_app(Settings(home=home, port=PORT), compiler=lambda tex: FAKE_PDF, extractor=extractor)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


@pytest.fixture
def tex_answer() -> tuple[str, dict]:
    return recorded("moderncv")


@pytest.fixture
def client(home: Path, tex_answer) -> TestClient:
    return _client(home, RecordedClaude(tex_answer[1]))


def _extract(client: TestClient, tex: str) -> dict:
    response = client.post("/api/profile/import/extract", json={"tex": tex, "send_to_anthropic": True}, headers=UI)
    assert response.status_code == 200, response.text
    return response.json()


def _decided(extracted: dict) -> tuple[list[str], list[str]]:
    excluded = [s["id"] for s in extracted["segments"] if s["status"] == "leftover"]
    accepted = [f["id"] for f in extracted["flags"] if f["acceptable"]]
    return excluded, accepted


def _approve(client: TestClient, tex: str, extracted: dict, **overrides) -> Any:
    excluded, accepted = _decided(extracted)
    body = {
        "tex": tex, "original_draft": extracted["draft"], "draft": extracted["draft"],
        "excluded": excluded, "accepted": accepted, "token": extracted["token"],
        "expected_version": None, "replacing": False, **overrides,
    }  # fmt: skip
    return client.post("/api/profile/import/approve", json=body, headers=UI)


def test_profile_reports_whether_ai_import_is_available(home: Path) -> None:
    assert _client(home, RecordedClaude()).get("/api/profile").json()["ai_import_available"] is True
    assert _client(home, None).get("/api/profile").json()["ai_import_available"] is False


def test_extract_needs_confirmation(client: TestClient, tex_answer) -> None:
    response = client.post("/api/profile/import/extract", json={"tex": tex_answer[0]}, headers=UI)
    assert response.status_code == 400


def test_extract_without_the_cli(home: Path, tex_answer) -> None:
    response = _client(home, None).post(
        "/api/profile/import/extract", json={"tex": tex_answer[0], "send_to_anthropic": True}, headers=UI
    )
    assert response.status_code == 503


@pytest.mark.parametrize(
    ("extractor", "code"),
    [
        (RecordedClaude(error=RewriterTimeout("slow")), 504),
        (RecordedClaude(error=RewriterError("down")), 502),
        (RecordedClaude({"header": {"name": "not a quote"}, "sections": []}), 502),
        (RecordedClaude(None), 502),
    ],
)
def test_extract_failures(home: Path, tex_answer, extractor, code: int) -> None:
    response = _client(home, extractor).post(
        "/api/profile/import/extract", json={"tex": tex_answer[0], "send_to_anthropic": True}, headers=UI
    )
    assert response.status_code == code


def test_extract_sends_only_content_pieces_and_writes_nothing(home: Path, tex_answer) -> None:
    claude = RecordedClaude(tex_answer[1])
    body = _extract(_client(home, claude), tex_answer[0])
    (prompt,) = claude.calls
    assert "[p5] \\name{Jordan}{Rivera}" in prompt
    assert "moderncvstyle" not in prompt and "% personal data" not in prompt
    assert body["ready"] is False
    assert len(body["token"]) == 64
    assert not (home / "profile").exists()


def test_check_writes_nothing(client: TestClient, home: Path, tex_answer) -> None:
    extracted = _extract(client, tex_answer[0])
    excluded, accepted = _decided(extracted)
    body = {"tex": tex_answer[0], "draft": extracted["draft"], "excluded": excluded, "accepted": accepted}
    response = client.post("/api/profile/import/check", json=body, headers=UI)
    assert response.status_code == 200
    assert response.json()["ready"] is True
    assert not (home / "profile").exists()


def test_approve_saves_the_source_and_profile(client: TestClient, home: Path, tex_answer) -> None:
    extracted = _extract(client, tex_answer[0])
    response = _approve(client, tex_answer[0], extracted)
    assert response.status_code == 201, response.text
    store = ProfileStore(home)
    assert store.load_source() == tex_answer[0]
    resume = store.load()
    assert resume is not None and resume.header.name == "Jordan Rivera"
    assert client.get("/api/profile").json()["profile_version"] == response.json()["profile_version"]


def test_approve_refuses_anything_unaccounted_for(client: TestClient, home: Path, tex_answer) -> None:
    extracted = _extract(client, tex_answer[0])
    excluded, accepted = _decided(extracted)
    response = _approve(client, tex_answer[0], extracted, excluded=excluded[1:])
    assert response.status_code == 422
    assert any("Software Engineer" in e for e in response.json()["detail"]["errors"])
    assert not (home / "profile").exists()


def test_approve_refuses_an_unaccepted_flag(client: TestClient, home: Path, tex_answer) -> None:
    extracted = _extract(client, tex_answer[0])
    excluded, accepted = _decided(extracted)
    assert _approve(client, tex_answer[0], extracted, accepted=accepted[1:]).status_code == 422
    assert not (home / "profile").exists()


def test_approve_reruns_the_checks_on_an_edited_draft(client: TestClient, home: Path, tex_answer) -> None:
    """The client can't declare a draft ready: an invented value fails the fresh checks."""
    extracted = _extract(client, tex_answer[0])
    edited = {**extracted["draft"]}
    edited["header"] = {**edited["header"], "phone": {"tex": "+1 (555) 999 9999", "src": ["p8"]}}
    response = _approve(client, tex_answer[0], extracted, draft=edited, ready=True)
    assert response.status_code == 422  # "ready" is not a field the server reads
    response = _approve(client, tex_answer[0], extracted, draft=edited)
    assert response.status_code == 422
    assert not (home / "profile").exists()


def test_approve_refuses_a_forged_token(client: TestClient, home: Path, tex_answer) -> None:
    extracted = _extract(client, tex_answer[0])
    assert _approve(client, tex_answer[0], extracted, token="0" * 64).status_code == 403
    other_source = tex_answer[0].replace("Lakeside University", "Lakeside College")
    assert _approve(client, other_source, extracted).status_code == 403
    assert not (home / "profile").exists()


def test_a_token_from_another_run_is_refused(home: Path, tex_answer) -> None:
    extracted = _extract(_client(home, RecordedClaude(tex_answer[1])), tex_answer[0])
    restarted = _client(home, RecordedClaude(tex_answer[1]))
    assert _approve(restarted, tex_answer[0], extracted).status_code == 403


def test_approve_checks_the_profile_version(client: TestClient, home: Path, tex_answer, sample_tex: str) -> None:
    extracted = _extract(client, tex_answer[0])
    assert client.post("/api/profile/import", json={"tex": sample_tex}, headers=UI).status_code == 201
    assert _approve(client, tex_answer[0], extracted).status_code == 409  # a profile appeared meanwhile
    assert ProfileStore(home).load_source() == sample_tex

    version = client.get("/api/profile").json()["profile_version"]
    assert _approve(client, tex_answer[0], extracted, expected_version="0" * 16, replacing=True).status_code == 409
    assert _approve(client, tex_answer[0], extracted, expected_version=version).status_code == 400
    response = _approve(client, tex_answer[0], extracted, expected_version=version, replacing=True)
    assert response.status_code == 201
    assert ProfileStore(home).load_source() == tex_answer[0]


def test_an_approved_draft_tailors_and_exports(client: TestClient, home: Path, tex_answer) -> None:
    extracted = _extract(client, tex_answer[0])
    assert _approve(client, tex_answer[0], extracted).status_code == 201

    posting = "Requirements\n- Kubernetes\n- Go\n"
    preview = client.post("/api/tailor/preview", json={"posting": posting}, headers=UI)
    assert preview.status_code == 200
    assert {m["term"] for m in preview.json()["report"]["matched"]} >= {"Kubernetes", "Go"}

    rendered = client.get("/api/profile/rendered.tex").text
    assert "Mentor at Code Club \\& local hackathons" in rendered

    created = client.post(
        "/api/applications", json={"company": "Initech", "role": "Platform Engineer", "posting": posting}, headers=UI
    )
    assert created.status_code == 201, created.text
    assert created.json()["pdf_filename"] == "Jordan-Rivera-Resume-Initech.pdf"


class PickableClaude(RecordedClaude):
    """A recorded extractor that remembers which model it was switched to."""

    def __init__(self, answer: Any, model: str | None = None, log: list | None = None) -> None:
        super().__init__(answer)
        self.model = model or "default"
        self.log = log if log is not None else []

    def model_choices(self) -> tuple[str, ...]:
        return ("claude-haiku-5-5",)

    def with_model(self, model: str) -> PickableClaude:
        return PickableClaude(self.answer, model, self.log)

    def structured(self, system: str, user: str, tool: dict) -> Any:
        self.log.append(self.model)
        return super().structured(system, user, tool)


def test_extract_follows_the_chosen_claude_model(home: Path, tex_answer) -> None:
    from app.rewrite.choice import AiChoice

    extractor = PickableClaude(tex_answer[1])
    client = _client(home, extractor)
    client.app.state.ai = AiChoice(PickableClaude(None), None, "claude")
    _extract(client, tex_answer[0])
    client.app.state.ai.select_model("claude", "claude-haiku-5-5")
    _extract(client, tex_answer[0])
    assert extractor.log == ["default", "claude-haiku-5-5"]
