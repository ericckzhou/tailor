"""Screening-question drafts: what the AI is shown, how its answer is cleaned, and the fact-check."""

import json
from typing import Any

import pytest

from app.answers.model import CustomAnswer
from app.latex.importer import import_resume
from app.lexicon import default_lexicon
from app.models.resume import Resume
from app.rewrite.provider import RewriterError
from app.screening.draft import (
    JobContext,
    ScreeningQuestion,
    clean_answer,
    draft_answers,
    review_answers,
    screening_user_prompt,
)

ACME = "b.acme-analytics.1"  # Cut report generation time by 35% ... PostgreSQL, FastAPI, AWS
JOB = JobContext(company="Initech", role="Backend Developer", posting="We build billing APIs in Python.")


class FakeRewriter:
    model = "fake-model"

    def __init__(self, answer: Any) -> None:
        self.answer = answer
        self.calls: list[tuple[str, str, dict]] = []

    def propose(self, request):  # pragma: no cover - not used here
        raise AssertionError

    def structured(self, system: str, user: str, tool: dict) -> Any:
        self.calls.append((system, user, tool))
        return self.answer


@pytest.fixture(scope="module")
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


def questions(*texts: str) -> tuple[ScreeningQuestion, ...]:
    return tuple(ScreeningQuestion(id=f"q{i}", question=t) for i, t in enumerate(texts, start=1))


def test_prompt_has_questions_job_and_experience_but_no_contact_details(resume: Resume) -> None:
    asked = (ScreeningQuestion(id="q1", question="Why Initech?", max_chars=500),)
    payload = json.loads(screening_user_prompt(asked, resume, JOB))
    assert payload["questions"] == [{"id": "q1", "question": "Why Initech?", "max_chars": 500}]
    assert payload["job"] == {"company": "Initech", "role": "Backend Developer", "posting": JOB.posting}
    assert any(b["id"] == ACME for b in payload["bullets"])
    text = json.dumps(payload)
    assert resume.header.name not in text and resume.header.email not in text
    if resume.header.phone:
        assert resume.header.phone not in text


def test_prompt_says_when_no_posting_is_known(resume: Resume) -> None:
    payload = json.loads(screening_user_prompt(questions("Why us?"), resume, JobContext("Initech", "Dev")))
    assert payload["job"]["posting"] == "(not available)"


def test_clean_answer_keeps_paragraphs_and_drops_markup() -> None:
    assert clean_answer("  I **built**   it.\r\n\r\n\r\nThen  more.\x07 ") == "I built it.\n\nThen more."


def test_review_keeps_known_ids_once() -> None:
    asked = questions("A?", "B?")
    data = {
        "answers": [
            {"id": "q1", "text": "First.", "evidence": [ACME, ACME, 3]},
            {"id": "q1", "text": "Duplicate.", "evidence": []},
            {"id": "nope", "text": "Stray.", "evidence": []},
            {"id": "q2", "text": "", "evidence": [], "reason": "  Only you know  your start date. "},
            "junk",
        ]
    }
    found = review_answers(data, asked)
    assert set(found) == {"q1", "q2"}
    assert found["q1"].text == "First." and found["q1"].evidence == (ACME,)
    assert found["q2"].reason == "Only you know your start date."


def test_review_rejects_a_bad_shape() -> None:
    with pytest.raises(RewriterError):
        review_answers({"answers": "nope"}, questions("A?"))


def test_drafts_are_fact_checked_and_skips_keep_their_reason(resume: Resume) -> None:
    rewriter = FakeRewriter(
        {
            "answers": [
                {"id": "q1", "text": "At Acme Analytics I cut report generation time by 35%.", "evidence": [ACME]},
                {"id": "q2", "text": "I cut report generation time by 80% on Kubernetes.", "evidence": [ACME]},
                {"id": "q3", "text": "", "evidence": [], "reason": "Your notice period."},
            ]
        }
    )
    asked = questions("Tell us about a performance win.", "Another one?", "When can you start?", "Anything else?")
    drafts = draft_answers(asked, resume, JOB, rewriter, default_lexicon())
    assert [d.id for d in drafts] == ["q1", "q2", "q3", "q4"]
    good, bad, skipped, missing = drafts
    assert good.check.ok and good.evidence == (ACME,)
    assert not bad.check.ok
    assert {(v.kind, v.value) for v in bad.check.violations} == {("metric", "80%"), ("tech", "Kubernetes")}
    assert skipped.text == "" and skipped.reason == "Your notice period." and skipped.check.ok
    assert missing.text == "" and "didn't answer" in missing.reason
    system, user, tool = rewriter.calls[0]
    assert tool["name"] == "submit_answers" and "never invent" in system.lower()


def test_unknown_citations_fail_the_draft(resume: Resume) -> None:
    rewriter = FakeRewriter({"answers": [{"id": "q1", "text": "I like backend work.", "evidence": ["b.nope.1"]}]})
    [draft] = draft_answers(questions("Why backend?"), resume, JOB, rewriter, default_lexicon())
    assert draft.check.unknown_evidence == ("b.nope.1",) and not draft.check.ok


def test_a_draft_speaking_for_the_candidate_fails(resume: Resume) -> None:
    text = "I'm a US citizen, can start immediately, and my salary expectation is flexible."
    rewriter = FakeRewriter({"answers": [{"id": "q1", "text": text, "evidence": [ACME]}]})
    [draft] = draft_answers(questions("Anything else we should know?"), resume, JOB, rewriter, default_lexicon())
    assert not draft.check.ok
    assert [v.value for v in draft.check.violations if v.kind == "personal"] == ["citizen", "start immediately", "my salary"]


def test_naming_a_start_or_salary_in_passing_is_not_a_claim(resume: Resume) -> None:
    text = "I started at Acme Analytics building salary-band reports and cut report generation time by 35%."
    rewriter = FakeRewriter({"answers": [{"id": "q1", "text": text, "evidence": [ACME]}]})
    [draft] = draft_answers(questions("Describe a performance win."), resume, JOB, rewriter, default_lexicon())
    assert not any(v.kind == "personal" for v in draft.check.violations)


def test_an_empty_answer_is_an_error(resume: Resume) -> None:
    with pytest.raises(RewriterError):
        draft_answers(questions("A?"), resume, JOB, FakeRewriter({"answers": []}), default_lexicon())


def test_confirmed_terms_widen_what_a_draft_may_name(resume: Resume) -> None:
    text = "At Acme Analytics I worked with Kubernetes."
    rewriter = FakeRewriter({"answers": [{"id": "q1", "text": text, "evidence": [ACME]}]})
    [plain] = draft_answers(questions("K8s?"), resume, JOB, rewriter, default_lexicon())
    assert not plain.check.ok
    [widened] = draft_answers(questions("K8s?"), resume, JOB, rewriter, default_lexicon(), terms={ACME: ["Kubernetes"]})
    assert widened.check.ok, widened.check.violations


SAVED = (CustomAnswer(question="Why do you want to work here?", answer="I like building billing systems."),)


def test_prompt_lists_saved_questions_but_never_their_answers(resume: Resume) -> None:
    payload = json.loads(screening_user_prompt(questions("Why us?"), resume, JOB, SAVED))
    assert payload["saved_questions"] == [{"n": 0, "question": "Why do you want to work here?"}]
    assert "billing systems" not in json.dumps(payload)


def test_prompt_leaves_out_saved_questions_when_there_are_none(resume: Resume) -> None:
    assert "saved_questions" not in json.loads(screening_user_prompt(questions("Why us?"), resume, JOB))


def test_a_question_the_ai_matches_gets_the_saved_answer_word_for_word(resume: Resume) -> None:
    rewriter = FakeRewriter({"answers": [{"id": "q1", "text": "", "evidence": [], "same_as": 0}]})
    [draft] = draft_answers(questions("Why us?"), resume, JOB, rewriter, default_lexicon(), saved=SAVED)
    assert draft.text == "I like building billing systems."
    assert draft.saved_question == "Why do you want to work here?"
    assert draft.check.ok and draft.evidence == () and draft.reason == ""
    system, _, tool = rewriter.calls[0]
    assert "same_as" in system and "same_as" in json.dumps(tool)


def test_a_match_to_no_saved_question_is_ignored(resume: Resume) -> None:
    rewriter = FakeRewriter(
        {"answers": [{"id": "q1", "text": "I like backend work.", "evidence": [], "same_as": 7}, {"id": "q2", "text": "", "evidence": [], "same_as": True}]}
    )
    first, second = draft_answers(questions("Why us?", "Why?"), resume, JOB, rewriter, default_lexicon(), saved=SAVED)
    assert first.text == "I like backend work." and first.saved_question == ""
    assert second.text == "" and second.saved_question == ""
