"""Prepared answers: finding the queued job a form belongs to, and using what the prep agent drafted."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.answers.model import AnswerBank, CustomAnswer
from app.answers.store import AnswerStore
from app.core.config import Settings
from app.latex.importer import import_resume
from app.lexicon import default_lexicon
from app.main import create_app
from app.models.resume import Resume
from app.profile.store import ProfileStore
from app.screening.draft import JobContext, ScreeningQuestion
from app.to_apply.answers import prepared_drafts, question_key
from app.to_apply.store import JobQueue, within_link

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
EXT_ORIGIN = "chrome-extension://abcdefghijklmnop"
LINK = "https://jobs.lever.co/initech/1234"
POSTING = "Backend Developer\nInitech\n\nWe use Python and PostgreSQL."
ACME = "b.acme-analytics.1"  # Cut report generation time by 35% ...
WIN = "At Acme Analytics I cut report generation time by 35%."
PREP = {
    "model": "prep-model",
    "answers": [
        {"question": "Tell us about a performance win.", "id": "q1", "text": WIN, "evidence": [ACME], "reason": "",
         "saved_question": "", "check": {"ok": True, "violations": [], "unknown_evidence": []}},
        {"question": "Why Initech?", "id": "q2", "text": "I like billing.", "evidence": [], "reason": "",
         "saved_question": "Why do you want to work here?", "check": {"ok": True, "violations": [], "unknown_evidence": []}},
        {"question": "Start date?", "id": "q3", "text": "", "evidence": [], "reason": "Your start date.",
         "saved_question": "", "check": {"ok": True, "violations": [], "unknown_evidence": []}},
    ],
}  # fmt: skip
STARRED = (CustomAnswer(question="Why do you want to work here?", answer="I like billing."),)


@pytest.fixture(scope="module")
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


def q(qid: str, text: str, max_chars: int | None = None) -> ScreeningQuestion:
    return ScreeningQuestion(id=qid, question=text, max_chars=max_chars)


# -- matching -------------------------------------------------------------------------


def test_question_key_ignores_case_spacing_star_and_end_punctuation() -> None:
    assert question_key("  Tell us about a  performance win. *") == "tell us about a performance win"
    assert question_key("* Why Initech?") == question_key("why initech")


def test_within_link_takes_the_link_and_pages_under_it() -> None:
    assert within_link(LINK + "/apply?src=x", LINK)
    assert within_link(LINK.upper() + "/", LINK)
    assert not within_link(LINK + "5", LINK)
    assert not within_link(None, LINK) and not within_link(LINK, None)


def test_prepared_drafts_reuses_rechecks_and_leaves_the_rest(resume: Resume) -> None:
    questions = (q("f1", "Tell us about a performance win *"), q("f2", "WHY INITECH"), q("f3", "Start date"), q("f4", "Anything else?"))
    drafts = prepared_drafts(PREP, questions, resume, default_lexicon(), JobContext("Initech", "Backend Developer"), saved=STARRED)
    assert set(drafts) == {"f1", "f2", "f3"}
    assert drafts["f1"].text == WIN and drafts["f1"].evidence == (ACME,) and drafts["f1"].check.ok
    assert drafts["f2"].saved_question == "Why do you want to work here?"
    assert drafts["f3"].text == "" and drafts["f3"].reason == "Your start date."


def test_a_prepared_starred_answer_is_read_from_the_bank_as_it_is_now(resume: Resume) -> None:
    questions = (q("f2", "Why Initech?"),)
    edited = (CustomAnswer(question="why do you want to work here", answer="Billing at scale."),)
    [draft] = prepared_drafts(PREP, questions, resume, default_lexicon(), JobContext(), saved=edited).values()
    assert draft.text == "Billing at scale." and draft.check.ok
    # Unstarred since the prep: the AI answers it afresh.
    assert prepared_drafts(PREP, questions, resume, default_lexicon(), JobContext()) == {}


def test_a_prepared_answer_speaking_for_the_candidate_fails(resume: Resume) -> None:
    prep = {"answers": [{**PREP["answers"][0], "text": WIN + " I am authorized to work in the US."}]}
    [draft] = prepared_drafts(prep, (q("f1", "Tell us about a performance win"),), resume, default_lexicon(), JobContext()).values()
    assert not draft.check.ok and draft.check.violations[-1].kind == "personal"


def test_a_prepared_answer_that_no_longer_checks_out_says_so(resume: Resume) -> None:
    prep = {"answers": [{**PREP["answers"][0], "text": "At Acme Analytics I cut report generation time by 90%."}]}
    [draft] = prepared_drafts(prep, (q("f1", "Tell us about a performance win"),), resume, default_lexicon(), JobContext()).values()
    assert not draft.check.ok


def test_a_prepared_answer_too_long_for_the_box_is_left_to_the_ai(resume: Resume) -> None:
    questions = (q("f1", "Tell us about a performance win", max_chars=10),)
    assert prepared_drafts(PREP, questions, resume, default_lexicon(), JobContext()) == {}


def test_no_prep_or_a_malformed_one_prepares_nothing(resume: Resume) -> None:
    questions = (q("f1", "Tell us about a performance win"),)
    assert prepared_drafts(None, questions, resume, default_lexicon(), JobContext()) == {}
    assert prepared_drafts({"answers": [1, {"question": 2}]}, questions, resume, default_lexicon(), JobContext()) == {}


def test_find_for_prefers_the_application_then_the_newest_waiting_link(home) -> None:
    queue = JobQueue(home)
    first = queue.add(posting=POSTING, company="Initech", role=None, job_url=LINK)
    other = queue.add(posting=POSTING, company="Hooli", role=None, job_url="https://jobs.lever.co/hooli/9")
    assert queue.find_for(page_url=LINK + "/apply").id == first.id
    assert queue.find_for(page_url="https://example.com/x") is None
    queue.mark_applied(other.id, "app_1")
    assert queue.find_for(application_id="app_1").id == other.id
    queue.mark_applied(first.id, "app_2")
    assert queue.find_for(page_url=LINK) is None  # applied jobs are found only by their application
    assert queue.find_for() is None


# -- the extension API ----------------------------------------------------------------


class FakeRewriter:
    model = "fake-model"

    def __init__(self) -> None:
        self.answer: Any = {"answers": [{"id": "f4", "text": WIN, "evidence": [ACME]}]}
        self.calls: list[str] = []

    def propose(self, request):  # pragma: no cover - not used here
        raise AssertionError

    def structured(self, system: str, user: str, tool: dict) -> Any:
        self.calls.append(user)
        return self.answer


@pytest.fixture
def rewriter() -> FakeRewriter:
    return FakeRewriter()


@pytest.fixture
def client(home, sample_tex: str, rewriter: FakeRewriter) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    AnswerStore(home).save(AnswerBank(custom=STARRED))
    app = create_app(Settings(home=home, port=PORT), compiler=lambda tex: b"%PDF-1.5 fake", rewriter=rewriter)
    client = TestClient(app, base_url=f"http://127.0.0.1:{PORT}")
    made = client.post("/api/queue", json={"posting": POSTING, "job_url": LINK}, headers=UI).json()
    app.state.queue.set_prep(made["id"], "ready", PREP)
    client.queue_id = made["id"]  # type: ignore[attr-defined]
    return client


def pair(client: TestClient) -> dict[str, str]:
    token = client.post("/api/extension/pair", json={}, headers=UI).json()["token"]
    return {"Authorization": f"Bearer {token}", "Origin": EXT_ORIGIN}


def test_the_form_of_a_queued_job_gets_its_prepared_answers(client: TestClient, rewriter: FakeRewriter) -> None:
    body = {
        "page_url": LINK + "/apply",
        "questions": [{"id": "f1", "question": "Tell us about a performance win"}, {"id": "f4", "question": "Anything else?"}],
    }
    response = client.post("/api/ext/draft-answers", json=body, headers=pair(client))
    assert response.status_code == 200, response.text
    result = response.json()
    first, second = result["drafts"]
    assert first["prepared"] is True and first["text"] == WIN and first["check"]["ok"]
    assert second["prepared"] is False and second["id"] == "f4"
    assert result["prepared"] == 1
    [prompt] = rewriter.calls
    assert "Anything else?" in prompt and "performance win" not in prompt


def test_all_questions_prepared_means_no_ai_call(client: TestClient, rewriter: FakeRewriter) -> None:
    body = {"page_url": LINK, "questions": [{"id": "f2", "question": "Why Initech?"}, {"id": "f3", "question": "Start date?"}]}
    result = client.post("/api/ext/draft-answers", json=body, headers=pair(client)).json()
    assert rewriter.calls == []
    assert result["model"] == "prep-model" and [d["prepared"] for d in result["drafts"]] == [True, True]


def test_after_save_and_apply_the_application_finds_the_job(client: TestClient, rewriter: FakeRewriter) -> None:
    made = client.post(
        "/api/applications",
        json={"company": "Initech", "role": "Backend Developer", "date": "2026-12-02", "posting": POSTING,
              "queue_id": client.queue_id},  # type: ignore[attr-defined]
        headers=UI,
    ).json()  # fmt: skip
    body = {"application_id": made["id"], "questions": [{"id": "f1", "question": "Tell us about a performance win"}]}
    result = client.post("/api/ext/draft-answers", json=body, headers=pair(client)).json()
    assert result["drafts"][0]["prepared"] is True and rewriter.calls == []


def test_another_page_gets_new_drafts(client: TestClient, rewriter: FakeRewriter) -> None:
    body = {"page_url": "https://example.com/apply", "questions": [{"id": "f4", "question": "Tell us about a performance win"}]}
    result = client.post("/api/ext/draft-answers", json=body, headers=pair(client)).json()
    assert result["drafts"][0]["prepared"] is False and len(rewriter.calls) == 1
