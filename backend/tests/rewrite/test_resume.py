import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.latex.importer import import_resume
from app.lexicon import default_lexicon
from app.main import create_app
from app.models.resume import Resume
from app.profile.store import ProfileStore
from app.rewrite.provider import RewriterError
from app.rewrite.resume import (
    MAX_BULLETS,
    RESUME_TOOL,
    build_resume_request,
    parse_resume_rewrites,
    resume_system_prompt,
    resume_user_prompt,
    reword_resume,
)
from app.tailor.posting import analyze_posting

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
POSTING = "Backend Developer\nat Initech\n\nRequirements\n- FastAPI, AWS\n- React"
A1, A2, W1 = "b.acme-analytics.1", "b.acme-analytics.2", "b.widget-co.1"
GOOD_A1 = "Built a **FastAPI** service on AWS that cached PostgreSQL queries, cutting report time by 35%."
INVENTED_A2 = "Led a Kubernetes migration for 40 analysts."


class FakeRewriter:
    model = "fake-model"

    def __init__(self, answer: Any) -> None:
        self.answer = answer
        self.calls: list[tuple[str, str, dict]] = []

    def propose(self, request):  # pragma: no cover - not used here
        raise AssertionError("single-bullet path used")

    def structured(self, system: str, user: str, tool: dict) -> Any:
        self.calls.append((system, user, tool))
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


@pytest.fixture(scope="module")
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


def _bullets(resume: Resume, *ids: str):
    by_id = {b.id: b for b in resume.all_bullets()}
    return tuple(by_id[i] for i in ids)


def test_request_carries_each_bullets_own_facts(resume: Resume) -> None:
    posting = analyze_posting(POSTING, default_lexicon())
    request = build_resume_request(_bullets(resume, A1, A2), posting, "Backend Developer")
    payload = json.loads(resume_user_prompt(request))
    assert payload["target_role"] == "Backend Developer"
    assert payload["job_focus"] == ["AWS", "FastAPI", "React"]
    first, second = payload["bullets"]
    assert first["id"] == A1 and first["numbers_allowed"] == ["35%"]
    assert first["technologies_allowed"] == ["PostgreSQL", "FastAPI", "AWS"]
    assert first["emphasize"] == ["AWS", "FastAPI"]
    assert second["technologies_allowed"] == ["C#", "ASP.NET"] and second["emphasize"] == []
    assert "Never start with a verb implying more ownership" in first["ownership"]
    system = resume_system_prompt(request)
    assert "never change the facts" in system and RESUME_TOOL["name"] in system


def test_rewordings_are_fact_checked_per_bullet(resume: Resume) -> None:
    rewriter = FakeRewriter(
        {"rewrites": [{"id": A1, "text": GOOD_A1}, {"id": A2, "text": INVENTED_A2}, {"id": "b.unknown", "text": "x"}]}
    )
    results = reword_resume(_bullets(resume, A1, A2, W1), None, None, rewriter, default_lexicon())
    by_id = {r.bullet_id: r for r in results}
    assert set(by_id) == {A1, A2, W1}
    assert by_id[A1].ok and by_id[A1].text == GOOD_A1 and by_id[A1].original.startswith("Cut report")
    assert not by_id[A2].ok and {v.kind for v in by_id[A2].violations} == {"metric", "tech", "scope"}
    assert not by_id[W1].ok and by_id[W1].error == "Claude did not reword this bullet"
    assert rewriter.calls[0][2] is RESUME_TOOL


def test_unchanged_or_malformed_wordings_are_not_ok(resume: Resume) -> None:
    (a1,) = _bullets(resume, A1)
    rewriter = FakeRewriter({"rewrites": [{"id": A1, "text": a1.variants[0].text}]})
    (result,) = reword_resume((a1,), None, None, rewriter, default_lexicon())
    assert not result.ok and result.error == "Claude kept the wording as it was"
    rewriter = FakeRewriter({"rewrites": [{"id": A1, "text": "Built " + "x" * 700}]})
    (result,) = reword_resume((a1,), None, None, rewriter, default_lexicon())
    assert not result.ok and "longer than" in (result.error or "")


@pytest.mark.parametrize("data", [None, {"rewrites": "x"}, {"rewrites": [{"id": 1, "text": "x"}]}, {"rewrites": [3]}])
def test_parse_rejects_bad_shapes(data: Any) -> None:
    with pytest.raises(RewriterError, match="unexpected"):
        parse_resume_rewrites(data)


def test_parse_keeps_first_answer_per_bullet() -> None:
    data = {"rewrites": [{"id": A1, "text": "one"}, {"id": A1, "text": "two"}]}
    assert parse_resume_rewrites(data) == {A1: "one"}


def test_bullet_count_is_bounded(resume: Resume) -> None:
    (a1,) = _bullets(resume, A1)
    with pytest.raises(ValueError, match="at most"):
        reword_resume((a1,) * (MAX_BULLETS + 1), None, None, FakeRewriter({}), default_lexicon())


def _client(home, sample_tex: str, rewriter) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, port=PORT), compiler=None, rewriter=rewriter)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def test_resume_endpoint_rewords_the_tailored_bullets_without_saving(home, sample_tex: str) -> None:
    rewriter = FakeRewriter({"rewrites": [{"id": A1, "text": GOOD_A1}]})
    client = _client(home, sample_tex, rewriter)
    before = (home / "profile" / "resume.yml").read_bytes()
    response = client.post(
        "/api/rewrite/resume", json={"posting": POSTING, "options": {"max_projects": 0}}, headers=UI
    )
    assert response.status_code == 200
    body = response.json()
    assert body["model"] == "fake-model"
    ids = [r["bullet_id"] for r in body["rewordings"]]
    assert ids == [A1, A2, W1]  # projects were left out by the options
    assert [r["ok"] for r in body["rewordings"]] == [True, False, False]
    assert json.loads(rewriter.calls[0][1])["target_role"] == "Backend Developer"
    assert (home / "profile" / "resume.yml").read_bytes() == before


def test_resume_endpoint_errors(home, sample_tex: str) -> None:
    off = _client(home, sample_tex, None)
    assert off.post("/api/rewrite/resume", json={"posting": POSTING}, headers=UI).status_code == 503
    failing = _client(home, sample_tex, FakeRewriter(RewriterError("Claude Code failed: x")))
    assert failing.post("/api/rewrite/resume", json={"posting": POSTING}, headers=UI).status_code == 502
    assert failing.post("/api/rewrite/resume", json={"posting": ""}, headers=UI).status_code == 422
