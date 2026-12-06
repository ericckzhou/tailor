"""Preparing queued jobs: the steps (tailor, gap fills, cover letter, screening answers), the worker, and the API."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.answers.model import CustomAnswer
from app.core.config import Settings
from app.latex.importer import import_resume
from app.main import create_app
from app.models.resume import Resume
from app.profile.store import ProfileStore
from app.rewrite.provider import RewriterError
from app.tailor.fetch import FetchError
from app.to_apply.prep import PrepDeps, PrepError, PrepWorker, prepare, summarize
from app.to_apply.store import JobQueue

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
FAKE_PDF = b"%PDF-1.5 fake"
POSTING = "Backend Developer\nInitech\n\nWe use Python and PostgreSQL."
LINK = "https://job-boards.greenhouse.io/initech/jobs/1"
ACME = "b.acme-analytics.1"  # Cut report generation time by 35% ...
LETTER = {"paragraphs": [{"text": "At Acme Analytics I cut report generation time by 35%.", "evidence": [ACME]}]}
SAVED = (CustomAnswer(question="Why do you want to work here?", answer="I like building billing systems."),)


class FakeRewriter:
    """Answers each tool by name; an exception in ``answers`` is raised instead."""

    model = "fake-model"

    def __init__(self, answers: dict[str, Any] | None = None) -> None:
        self.answers = {
            "submit_cover_letter": LETTER,
            "submit_answers": {"answers": [{"id": "q1", "text": "", "evidence": [], "same_as": 0}]},
            "submit_term_fills": {"terms": []},
            **(answers or {}),
        }
        self.tools: list[str] = []

    def propose(self, request):  # pragma: no cover - not used here
        raise AssertionError

    def structured(self, system: str, user: str, tool: dict) -> Any:
        self.tools.append(tool["name"])
        answer = self.answers[tool["name"]]
        if isinstance(answer, Exception):
            raise answer
        return answer


@pytest.fixture(scope="module")
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


def deps(resume: Resume | None, rewriter: FakeRewriter | None, *, letters: bool = True, questions=("Why are you interested in Initech?",)) -> PrepDeps:
    def asked(url: str | None) -> tuple[str, ...]:
        if isinstance(questions, Exception):
            raise questions
        return tuple(questions)

    return PrepDeps(
        profile=lambda: resume,
        rewriter=lambda: rewriter,
        saved_answers=lambda: SAVED,
        letters=lambda: letters,
        questions=asked,
    )


def queued(home) -> tuple[JobQueue, str]:
    queue = JobQueue(home)
    item = queue.add(posting=POSTING, company="Initech", role="Backend Developer", job_url=LINK)
    return queue, item.id


# -- the steps ------------------------------------------------------------------------


def test_prepare_drafts_the_letter_and_answers(home, resume: Resume) -> None:
    queue, item_id = queued(home)
    rewriter = FakeRewriter()
    prep = prepare(queue.get(item_id), deps(resume, rewriter))
    assert prep["model"] == "fake-model" and prep["notes"] == []
    assert prep["letter"]["paragraphs"][0]["text"].startswith("At Acme Analytics")
    assert [c["ok"] for c in prep["letter_checks"]] == [True]
    [answer] = prep["answers"]
    assert answer["question"] == "Why are you interested in Initech?"
    assert answer["text"] == "I like building billing systems." and answer["saved_question"] == "Why do you want to work here?"
    assert isinstance(prep["gaps"], list)
    assert "submit_cover_letter" in rewriter.tools and "submit_answers" in rewriter.tools


def test_prepare_leaves_out_the_letter_when_it_is_off(home, resume: Resume) -> None:
    queue, item_id = queued(home)
    rewriter = FakeRewriter()
    prep = prepare(queue.get(item_id), deps(resume, rewriter, letters=False))
    assert prep["letter"] is None and "submit_cover_letter" not in rewriter.tools


def test_no_questions_means_no_answers(home, resume: Resume) -> None:
    queue, item_id = queued(home)
    rewriter = FakeRewriter()
    prep = prepare(queue.get(item_id), deps(resume, rewriter, questions=()))
    assert prep["answers"] == [] and "submit_answers" not in rewriter.tools


def test_a_failing_step_is_a_note_and_the_others_still_run(home, resume: Resume) -> None:
    queue, item_id = queued(home)
    rewriter = FakeRewriter({"submit_cover_letter": RewriterError("the AI took too long to answer")})
    prep = prepare(queue.get(item_id), deps(resume, rewriter, questions=FetchError("the board is down")))
    assert prep["letter"] is None and prep["answers"] == []
    assert prep["notes"] == ["Cover letter: the AI took too long to answer", "Questions: the board is down"]


def test_prepare_needs_a_profile_and_an_ai(home, resume: Resume) -> None:
    queue, item_id = queued(home)
    with pytest.raises(PrepError, match="resume"):
        prepare(queue.get(item_id), deps(None, FakeRewriter()))
    with pytest.raises(PrepError, match="AI"):
        prepare(queue.get(item_id), deps(resume, None))


def test_summary_counts_what_was_prepared() -> None:
    prep = {"gaps": [{"term": "Go"}], "letter": LETTER, "letter_checks": [{"ok": False}], "answers": [{}, {}], "notes": ["x"]}
    assert summarize(prep) == {"gaps": 1, "letter": True, "letter_ok": False, "answers": 2, "notes": ["x"], "error": ""}
    assert summarize({"error": "no AI"})["error"] == "no AI"
    assert summarize(None) is None


# -- the worker -----------------------------------------------------------------------


def test_worker_prepares_each_job_in_turn(home, resume: Resume) -> None:
    queue, item_id = queued(home)
    worker = PrepWorker(queue, deps(resume, FakeRewriter()), background=False)
    worker.enqueue(item_id)
    assert queue.get(item_id).prep_status == "waiting"
    worker.drain()
    item = queue.get(item_id)
    assert item.prep_status == "ready" and item.prep["letter"] is not None


def test_worker_records_why_a_job_failed(home) -> None:
    queue, item_id = queued(home)
    worker = PrepWorker(queue, deps(None, FakeRewriter()), background=False)
    worker.enqueue(item_id)
    worker.drain()
    item = queue.get(item_id)
    assert item.prep_status == "failed" and "resume" in item.prep["error"]


def test_worker_skips_removed_and_applied_jobs(home, resume: Resume) -> None:
    queue, first = queued(home)
    second = queue.add(posting=POSTING, company="Hooli", role="SRE", job_url=None).id
    rewriter = FakeRewriter()
    worker = PrepWorker(queue, deps(resume, rewriter), background=False)
    worker.enqueue(first)
    worker.enqueue(second)
    queue.remove(first)
    queue.mark_applied(second, "2026-12-02_hooli_sre")
    worker.drain()
    assert rewriter.tools == []


def test_worker_picks_up_jobs_left_unprepared(home, resume: Resume) -> None:
    queue, item_id = queued(home)
    queue.set_prep(item_id, "preparing", None)  # the app stopped mid-way
    worker = PrepWorker(queue, deps(resume, FakeRewriter()), background=False)
    worker.resume()
    worker.drain()
    assert queue.get(item_id).prep_status == "ready"



def test_a_prep_asked_for_again_midway_is_not_overwritten_by_the_old_one(home, resume: Resume) -> None:
    from dataclasses import replace

    queue, item_id = queued(home)
    runs: list[str] = []
    worker: PrepWorker

    def profile() -> Resume:
        runs.append(queue.get(item_id).posting)
        if len(runs) == 1:  # the user edits the posting while the first prep runs
            queue.update(item_id, {"posting": "The new posting"})
            worker.enqueue(item_id)
        return resume

    worker = PrepWorker(queue, replace(deps(resume, FakeRewriter()), profile=profile), background=False)
    worker.enqueue(item_id)
    worker.drain()
    assert runs == [POSTING, "The new posting"]
    assert queue.get(item_id).prep_status == "ready"

# -- API ------------------------------------------------------------------------------


@pytest.fixture
def app(home, sample_tex: str):
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    return create_app(Settings(home=home, port=PORT), compiler=lambda tex: FAKE_PDF, rewriter=FakeRewriter())


@pytest.fixture
def client(app) -> TestClient:
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def test_added_jobs_are_prepared(app, client: TestClient) -> None:
    made = client.post("/api/queue", json={"posting": POSTING}, headers=UI).json()
    [listed] = client.get("/api/queue", headers=UI).json()["items"]
    assert listed["prep_status"] == "waiting" and "prep" not in listed
    app.state.prep.drain()
    [listed] = client.get("/api/queue", headers=UI).json()["items"]
    assert listed["prep_status"] == "ready"
    assert listed["prep_summary"]["letter"] is True
    full = client.get(f"/api/queue/{made['id']}", headers=UI).json()
    assert full["prep"]["letter"]["paragraphs"]
    assert full["prep"]["letter_filename"].endswith("-Cover-Letter-Initech.pdf")


def test_prepare_again_and_not_found(app, client: TestClient) -> None:
    made = client.post("/api/queue", json={"posting": POSTING}, headers=UI).json()
    app.state.prep.drain()
    again = client.post(f"/api/queue/{made['id']}/prepare", json={}, headers=UI)
    assert again.status_code == 202 and again.json()["prep_status"] == "waiting"
    assert client.post("/api/queue/q_nope12345/prepare", json={}, headers=UI).status_code == 404


def test_cover_letters_can_be_turned_off(app, client: TestClient) -> None:
    assert client.get("/api/preferences", headers=UI).json()["prep_letters"] is True
    off = client.put("/api/preferences", json={"auto_reject_days": None, "prep_letters": False}, headers=UI)
    assert off.json()["prep_letters"] is False
    made = client.post("/api/queue", json={"posting": POSTING}, headers=UI).json()
    app.state.prep.drain()
    assert client.get(f"/api/queue/{made['id']}", headers=UI).json()["prep"]["letter"] is None
