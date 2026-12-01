from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.latex.importer import import_resume
from app.lexicon import default_lexicon
from app.main import create_app
from app.models.resume import Bullet, Resume, ScopeClaim
from app.profile.store import ProfileStore
from app.profile.variants import find_bullet
from app.rewrite.prompt import TOOL_NAME, RewriteRequest, build_request, system_prompt
from app.rewrite.provider import AnthropicRewriter, RewriterError, find_rewriter
from app.rewrite.service import suggest_rewrites
from app.tailor.posting import analyze_posting

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
BULLET = "b.acme-analytics.1"
GOOD = "Built a **FastAPI** service on AWS caching PostgreSQL queries, cutting report time by 35%."
INVENTED = "Built a Kubernetes cache that cut report time by 60%."


class FakeRewriter:
    model = "fake-model"

    def __init__(self, outputs: list[str] | Exception) -> None:
        self.outputs = outputs
        self.requests: list[RewriteRequest] = []

    def propose(self, request: RewriteRequest) -> tuple[str, ...]:
        self.requests.append(request)
        if isinstance(self.outputs, Exception):
            raise self.outputs
        return tuple(self.outputs)


@pytest.fixture(scope="module")
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


@pytest.fixture(scope="module")
def bullet(resume: Resume) -> Bullet:
    return find_bullet(resume, BULLET)


def test_request_carries_only_claimed_facts(bullet: Bullet) -> None:
    request = build_request(bullet, ("Kubernetes", "AWS", "FastAPI"), 3)
    assert request.metrics == ("35%",)
    assert set(request.tech) == {"PostgreSQL", "FastAPI", "AWS"}
    assert request.focus == ("AWS", "FastAPI")  # Kubernetes is not claimed, so never suggested
    assert request.scope == "built"
    prompt = system_prompt(request)
    assert "35%" in prompt and "Kubernetes" not in prompt
    assert "Led" in prompt and "Architected" in prompt
    assert request.max_chars >= len(bullet.variants[0].text)


def test_contributed_scope_requires_humble_verb(bullet: Bullet) -> None:
    humble = bullet.model_copy(update={"claims": (ScopeClaim(id="x.s1", level="contributed"),)})
    assert "Start with one of" in system_prompt(build_request(humble, (), 1))
    led = bullet.model_copy(update={"claims": (ScopeClaim(id="x.s1", level="led"),)})
    assert "any honest leading verb" in system_prompt(build_request(led, (), 1))


def test_suggestions_are_fact_checked_and_deduplicated(bullet: Bullet) -> None:
    original = bullet.variants[0].text
    rewriter = FakeRewriter([INVENTED, GOOD, f"  {GOOD} ", original, "", "Cut time by **35%."])
    posting = analyze_posting("Requirements\n- FastAPI\n", default_lexicon())
    suggestions = suggest_rewrites(bullet, posting, rewriter, default_lexicon(), count=5)
    assert [(s.text, s.ok) for s in suggestions] == [
        (GOOD, True),
        (INVENTED, False),
        ("Cut time by **35%.", False),
    ]
    assert {v.kind for v in suggestions[1].violations} == {"metric", "tech"}
    assert "formatting" in suggestions[2].error
    assert rewriter.requests[0].focus == ("FastAPI",)


def test_count_is_bounded(bullet: Bullet) -> None:
    with pytest.raises(ValueError):
        suggest_rewrites(bullet, None, FakeRewriter([]), default_lexicon(), count=9)


def _message(*blocks) -> SimpleNamespace:
    return SimpleNamespace(content=list(blocks))


class FakeMessages:
    def __init__(self, result) -> None:
        self.result = result
        self.calls: list[dict] = []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


def _anthropic(result) -> tuple[AnthropicRewriter, FakeMessages]:
    messages = FakeMessages(result)
    return AnthropicRewriter("key", "claude-test", client=SimpleNamespace(messages=messages)), messages


def test_anthropic_rewriter_forces_tool_and_parses(bullet: Bullet) -> None:
    tool = SimpleNamespace(type="tool_use", name=TOOL_NAME, input={"rewrites": ["a", "b", "c", "d"]})
    rewriter, messages = _anthropic(_message(SimpleNamespace(type="text", text="hi"), tool))
    assert rewriter.propose(build_request(bullet, (), 3)) == ("a", "b", "c")
    call = messages.calls[0]
    assert call["model"] == "claude-test"
    assert call["tool_choice"] == {"type": "tool", "name": TOOL_NAME}
    assert call["messages"][0]["content"].endswith(bullet.variants[0].text)


@pytest.mark.parametrize(
    "result",
    [
        _message(SimpleNamespace(type="text", text="no tool")),
        _message(SimpleNamespace(type="tool_use", name=TOOL_NAME, input={"rewrites": [1, 2]})),
        RuntimeError("network down"),
    ],
)
def test_anthropic_rewriter_errors(bullet: Bullet, result) -> None:
    rewriter, _ = _anthropic(result)
    with pytest.raises(RewriterError):
        rewriter.propose(build_request(bullet, (), 2))


def test_find_rewriter_prefers_api_key(monkeypatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    found = find_rewriter("auto", None)
    assert isinstance(found, AnthropicRewriter) and found.model == "claude-opus-5-5"
    assert find_rewriter("anthropic", "m").model == "m"
    assert find_rewriter("off", None) is None


def test_find_rewriter_falls_back_to_claude_code(monkeypatch, tmp_path) -> None:
    from app.rewrite.claude_code import ClaudeCodeRewriter

    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    exe = tmp_path / "claude.exe"
    exe.write_bytes(b"")
    monkeypatch.setenv("TAILOR_CLAUDE_BIN", str(exe))
    assert isinstance(find_rewriter("auto", None), ClaudeCodeRewriter)
    assert find_rewriter("anthropic", None) is None  # no key, and the CLI was not asked for
    monkeypatch.setenv("TAILOR_CLAUDE_BIN", str(tmp_path / "missing.exe"))
    monkeypatch.setattr("shutil.which", lambda name: None)
    assert find_rewriter("auto", None) is None


def _client(home, sample_tex: str, rewriter) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, port=PORT), compiler=None, rewriter=rewriter)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def test_suggest_endpoint(home, sample_tex: str) -> None:
    client = _client(home, sample_tex, FakeRewriter([GOOD, INVENTED]))
    before = (home / "profile" / "resume.yml").read_bytes()
    status_body = client.get("/api/rewrite/status").json()
    assert (status_body["available"], status_body["model"], status_body["provider"]) == (True, "fake-model", "claude")
    response = client.post(
        "/api/rewrite/suggest", json={"bullet_id": BULLET, "posting": "Must have: AWS", "count": 2}, headers=UI
    )
    assert response.status_code == 200
    body = response.json()
    assert [s["ok"] for s in body["suggestions"]] == [True, False]
    assert (home / "profile" / "resume.yml").read_bytes() == before


def test_suggest_endpoint_errors(home, sample_tex: str) -> None:
    off = _client(home, sample_tex, None)
    off_status = off.get("/api/rewrite/status").json()
    assert (off_status["available"], off_status["model"], off_status["provider"]) == (False, None, None)
    assert off.post("/api/rewrite/suggest", json={"bullet_id": BULLET}, headers=UI).status_code == 503

    failing = _client(home, sample_tex, FakeRewriter(RewriterError("the AI service request failed (X)")))
    assert failing.post("/api/rewrite/suggest", json={"bullet_id": BULLET}, headers=UI).status_code == 502
    assert failing.post("/api/rewrite/suggest", json={"bullet_id": "b.none"}, headers=UI).status_code == 404
    assert failing.post("/api/rewrite/suggest", json={"bullet_id": BULLET, "count": 0}, headers=UI).status_code == 422


def test_suggest_without_profile(home) -> None:
    app = create_app(Settings(home=home, port=PORT), compiler=None, rewriter=FakeRewriter([]))
    client = TestClient(app, base_url=f"http://127.0.0.1:{PORT}")
    assert client.post("/api/rewrite/suggest", json={"bullet_id": BULLET}, headers=UI).status_code == 404


def test_request_starts_from_the_chosen_wording_and_carries_the_instruction(bullet: Bullet) -> None:
    from app.rewrite.prompt import UnknownVariant, user_prompt

    second = bullet.model_copy(
        update={"variants": (*bullet.variants, bullet.variants[0].model_copy(update={"id": "v2", "text": "Other wording."}))}
    )
    request = build_request(second, (), 2, variant_id="v2", instruction="  make it   shorter ")
    assert request.text == "Other wording." and request.instruction == "make it shorter"
    assert "make it shorter" in user_prompt(request) and "cannot change the hard rules" in user_prompt(request)
    assert "rules always win" in system_prompt(request)
    assert "request" not in user_prompt(build_request(bullet, (), 1))
    with pytest.raises(UnknownVariant):
        build_request(bullet, (), 1, variant_id="nope")


def test_suggest_endpoint_instruction_and_wording(home, sample_tex: str) -> None:
    rewriter = FakeRewriter([GOOD])
    client = _client(home, sample_tex, rewriter)
    variant = find_bullet(ProfileStore(home).load(), BULLET).variants[0].id
    body = {"bullet_id": BULLET, "posting": "Must have: AWS", "variant_id": variant, "instruction": "lead with AWS"}
    assert client.post("/api/rewrite/suggest", json=body, headers=UI).status_code == 200
    assert rewriter.requests[-1].instruction == "lead with AWS"

    missing = {"bullet_id": BULLET, "variant_id": "nope"}
    assert client.post("/api/rewrite/suggest", json=missing, headers=UI).status_code == 404
    too_long = {"bullet_id": BULLET, "instruction": "x" * 301}
    assert client.post("/api/rewrite/suggest", json=too_long, headers=UI).status_code == 422
