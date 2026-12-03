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
from app.rewrite.gaps import GAPS_TOOL, fill_missing_terms, gaps_system_prompt, gaps_user_prompt, review_fills
from app.rewrite.provider import RewriterError
from app.tailor.plan import tailor

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
POSTING = "Backend Developer\nat Initech\n\nRequirements\n- TDD\n- LLM Evaluation\n- Kubernetes\n- Jest"
WIDGET, NOTE1, NOTE2 = "b.widget-co.1", "b.notebook.1", "b.notebook.2"
TDD_TWEAK = "Added React components and Jest tests (TDD) for the billing dashboard, raising coverage to 80%."
EVAL_TWEAK = "Improved Recall@5 by +18% with a reranker and an LLM evaluation harness; packaged with Docker."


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


def fills(resume: Resume, answer: Any, posting: str = POSTING):
    result = tailor(resume, posting, default_lexicon())
    return {f.term: f for f in review_fills(answer, result, default_lexicon())}


def answer(*terms: dict) -> dict:
    return {"terms": list(terms)}


TDD = {
    "term": "TDD",
    "supported": True,
    "reason": "Wrote Jest tests alongside the components.",
    "evidence": [WIDGET, "skill.tools-cloud"],
    "skill_category": "skill.tools-cloud",
    "skill_item": "TDD (Test-Driven Development)",
    "bullets": [{"id": WIDGET, "text": TDD_TWEAK}],
}


def test_prompt_sends_only_missing_terms_and_the_page(resume: Resume) -> None:
    result = tailor(resume, POSTING, default_lexicon())
    payload = json.loads(gaps_user_prompt(result, default_lexicon()))
    assert [t["term"] for t in payload["missing_terms"]] == ["Kubernetes", "LLM Evaluation", "TDD"]
    tdd = next(t for t in payload["missing_terms"] if t["term"] == "TDD")
    assert tdd["also_written_as"] == ["Test-Driven Development"] and tdd["required"] is True
    assert "Jest" not in [t["term"] for t in payload["missing_terms"]]  # already on the page
    bullet = next(b for b in payload["bullets"] if b["id"] == WIDGET)
    assert bullet["text"].startswith("Added React components") and bullet["technologies"] == ["React", "Jest"]
    assert {"id": "skill.tools-cloud", "label": "Tools & Cloud", "items": ["Jest", "Docker", "Git", "AWS"]} in payload["skills"]
    assert payload["projects"][0]["id"] == "proj.notebook"
    system = gaps_system_prompt()
    assert GAPS_TOOL["name"] in system and "reason" in system


def test_supported_term_gets_a_skill_and_a_fact_checked_bullet_tweak(resume: Resume) -> None:
    tdd = fills(resume, answer(TDD))["TDD"]
    assert tdd.supported and tdd.required and tdd.evidence == (WIDGET, "skill.tools-cloud")
    assert tdd.skill is not None
    assert (tdd.skill.category_id, tdd.skill.category_label, tdd.skill.item) == (
        "skill.tools-cloud", "Tools & Cloud", "TDD (Test-Driven Development)",
    )  # fmt: skip
    (tweak,) = tdd.bullets
    assert tweak.ok and tweak.bullet_id == WIDGET and tweak.text == TDD_TWEAK
    assert tweak.original.startswith("Added React components and Jest tests for")


def test_tweak_that_adds_any_other_fact_is_not_ok(resume: Resume) -> None:
    invented = "Added React components and Jest tests (TDD) on Kubernetes, raising coverage to 95%."
    tdd = fills(resume, answer({**TDD, "bullets": [{"id": WIDGET, "text": invented}]}))["TDD"]
    (tweak,) = tdd.bullets
    assert not tweak.ok and {(v.kind, v.value) for v in tweak.violations} == {("tech", "Kubernetes"), ("metric", "95%")}


def test_tweak_must_name_the_term_differ_and_be_on_cited_page_bullets(resume: Resume) -> None:
    same = fills(resume, answer({**TDD, "bullets": [{"id": WIDGET, "text": resume.experience[1].bullets[0].variants[0].text}]}))
    assert not same["TDD"].bullets[0].ok and same["TDD"].bullets[0].error == "the AI kept the wording as it was"
    unnamed = "Added React components and Jest suites for the billing dashboard, raising coverage to 80%."
    missing = fills(resume, answer({**TDD, "bullets": [{"id": WIDGET, "text": unnamed}]}))["TDD"].bullets[0]
    assert not missing.ok and missing.error == "the new wording doesn't mention TDD"
    uncited = fills(resume, answer({**TDD, "bullets": [{"id": NOTE1, "text": "Built TDD things."}, {"id": "b.nope", "text": "x"}]}))
    assert uncited["TDD"].bullets == ()


def test_unsupported_unknown_and_unanswered_terms(resume: Resume) -> None:
    result = fills(
        resume,
        answer(
            {"term": "kubernetes", "supported": False, "reason": "No container orchestration on the resume."},
            {"term": "Rust", "supported": True, "reason": "made up", "evidence": [WIDGET]},
            {"term": "TDD", "supported": True, "reason": "no evidence", "evidence": ["b.nope"]},
        ),
    )
    assert list(result) == ["Kubernetes", "LLM Evaluation", "TDD"]  # Rust was never missing
    k8s = result["Kubernetes"]
    assert not k8s.supported and k8s.reason == "No container orchestration on the resume."
    # Still suggests where the user would list it if it is true of them anyway.
    assert k8s.skill is not None and (k8s.skill.category_id, k8s.skill.item) == ("skill.tools-cloud", "Kubernetes")
    assert not result["LLM Evaluation"].supported and result["LLM Evaluation"].reason == "The AI gave no answer for this term."
    assert not result["TDD"].supported and result["TDD"].skill is None and result["TDD"].bullets == ()


def test_skill_category_falls_back_to_the_terms_area_and_item_must_name_the_term(resume: Resume) -> None:
    llm = {
        "term": "LLM Evaluation",
        "supported": True,
        "reason": "Measured Recall@5 of a retrieval pipeline with LLM summaries.",
        "evidence": [NOTE1, NOTE2],
        "skill_category": "skill.nope",
        "skill_item": "Evals, really",
        "bullets": [{"id": NOTE2, "text": EVAL_TWEAK}],
    }
    tdd = {**TDD, "skill_category": None, "skill_item": None}
    result = fills(resume, answer(llm, tdd))
    # No category is about AI or testing in the sample resume, so neither gets a skill line...
    assert result["LLM Evaluation"].skill is None and result["TDD"].skill is None
    assert result["LLM Evaluation"].bullets[0].ok
    # ...but a category named for the term's area is found, and a bad item falls back to the term.
    tools = resume.model_copy(
        update={"skills": tuple(c.model_copy(update={"label": "Testing & AI"}) if c.id == "skill.tools-cloud" else c for c in resume.skills)}
    )
    result = fills(tools, answer(llm, tdd))
    assert (result["LLM Evaluation"].skill.category_id, result["LLM Evaluation"].skill.item) == ("skill.tools-cloud", "LLM Evaluation")
    assert result["TDD"].skill.item == "TDD"


@pytest.mark.parametrize("data", [None, {"terms": "x"}, {"terms": [{"term": 3}]}, {"terms": [7]}])
def test_bad_shapes_are_rejected(resume: Resume, data: Any) -> None:
    with pytest.raises(RewriterError, match="unexpected"):
        fills(resume, data)


def test_nothing_missing_skips_the_ai(resume: Resume) -> None:
    rewriter = FakeRewriter(RewriterError("should not be called"))
    assert fill_missing_terms(tailor(resume, "Requirements\n- Jest", default_lexicon()), rewriter, default_lexicon()) == ()
    assert rewriter.calls == []


def _client(home, sample_tex: str, rewriter) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, port=PORT), compiler=None, rewriter=rewriter)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def test_gaps_endpoint_answers_for_the_page_without_saving(home, sample_tex: str) -> None:
    rewriter = FakeRewriter(answer(TDD))
    client = _client(home, sample_tex, rewriter)
    before = (home / "profile" / "resume.yml").read_bytes()
    body = {"posting": POSTING, "options": {"max_projects": 0}, "skills": {"skill.tools-cloud": ["Jest", "Docker"]}}
    response = client.post("/api/rewrite/gaps", json=body, headers=UI)
    assert response.status_code == 200
    data = response.json()
    assert data["model"] == "fake-model"
    assert [t["term"] for t in data["terms"]] == ["Kubernetes", "LLM Evaluation", "TDD"]
    tdd = data["terms"][2]
    assert tdd["skill"] == {"category_id": "skill.tools-cloud", "category_label": "Tools & Cloud", "item": "TDD (Test-Driven Development)"}
    assert tdd["bullets"][0]["ok"] is True
    sent = json.loads(rewriter.calls[0][1])
    assert sent["projects"] == []  # left out by the options
    assert next(s for s in sent["skills"] if s["id"] == "skill.tools-cloud")["items"] == ["Jest", "Docker"]
    assert (home / "profile" / "resume.yml").read_bytes() == before


def test_gaps_endpoint_errors(home, sample_tex: str) -> None:
    off = _client(home, sample_tex, None)
    assert off.post("/api/rewrite/gaps", json={"posting": POSTING}, headers=UI).status_code == 503
    failing = _client(home, sample_tex, FakeRewriter(RewriterError("Claude Code failed: x")))
    assert failing.post("/api/rewrite/gaps", json={"posting": POSTING}, headers=UI).status_code == 502
    assert failing.post("/api/rewrite/gaps", json={"posting": ""}, headers=UI).status_code == 422
    assert off.post("/api/rewrite/resume", json={"posting": POSTING}, headers=UI).status_code in (404, 405)
