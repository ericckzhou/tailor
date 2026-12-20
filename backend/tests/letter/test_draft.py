import json
from typing import Any

import pytest

from app.latex.importer import import_resume
from app.letter.draft import LETTER_TOOL, draft_letter, letter_system_prompt, letter_user_prompt, review_draft
from app.lexicon import default_lexicon
from app.models.resume import Resume
from app.rewrite.provider import RewriterError
from app.tailor.plan import tailor

POSTING = "Backend Developer\nat Initech\n\nRequirements\n- PostgreSQL\n- FastAPI\n- Kubernetes"
ACME = "b.acme-analytics.1"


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


def test_prompt_sends_the_job_and_the_page_but_no_contact_details(resume: Resume) -> None:
    result = tailor(resume, POSTING, default_lexicon())
    payload = json.loads(letter_user_prompt(result, POSTING, "Initech", "Backend Developer", "keep it short"))
    assert payload["job"] == {"company": "Initech", "role": "Backend Developer", "posting": POSTING}
    assert payload["instruction"] == "keep it short"
    acme = next(b for b in payload["bullets"] if b["id"] == ACME)
    assert acme["entry"] == "Backend Developer at Acme Analytics" and "35%" in acme["text"]
    assert payload["projects"][0]["id"] == "proj.notebook" and "Docker" in payload["projects"][0]["tech"]
    assert any(e["id"].startswith("edu.") for e in payload["education"])
    text = json.dumps(payload)
    for private in ("Alex Example", "alex@example.com", "555", "linkedin.example", "Springfield"):
        assert private not in text
    system = letter_system_prompt()
    assert LETTER_TOOL["name"] in system and "evidence" in system


def test_prompt_names_the_posting_terms_the_page_shows_and_where(resume: Resume) -> None:
    result = tailor(resume, POSTING, default_lexicon())
    payload = json.loads(letter_user_prompt(result, POSTING, "Initech", "Backend Developer", lexicon=default_lexicon()))
    matched = {m["term"]: m["shown_in"] for m in payload["matched_requirements"]}
    assert ACME in matched["PostgreSQL"]
    assert "proj.notebook" in matched["FastAPI"]
    assert "Kubernetes" not in matched  # asked for, but not on the page
    assert "matched_requirements" in letter_system_prompt()


def test_review_keeps_good_paragraphs_and_known_citations(resume: Resume) -> None:
    data = {
        "paragraphs": [
            {"text": "  I want to build Initech's  reporting tools. ", "evidence": []},
            {"text": "At Acme Analytics I cut report time by 35%.", "evidence": [ACME, "b.made-up.9", ACME]},
            {"text": "", "evidence": []},
            "not a paragraph",
        ]
    }
    letter = review_draft(data, resume)
    assert [p.text for p in letter.paragraphs] == [
        "I want to build Initech's reporting tools.",
        "At Acme Analytics I cut report time by 35%.",
    ]
    assert letter.paragraphs[1].evidence == (ACME,)


@pytest.mark.parametrize("data", [None, {}, {"paragraphs": []}, {"paragraphs": [{"text": " "}]}])
def test_review_rejects_an_empty_answer(resume: Resume, data: Any) -> None:
    with pytest.raises(RewriterError):
        review_draft(data, resume)


def test_draft_letter_asks_once_and_checks_each_paragraph(resume: Resume) -> None:
    rewriter = FakeRewriter(
        {"paragraphs": [{"text": "I cut report time by 35%.", "evidence": [ACME]}, {"text": "I ran Kubernetes.", "evidence": [ACME]}]}
    )
    result = tailor(resume, POSTING, default_lexicon())
    letter, checks = draft_letter(result, resume, POSTING, "Initech", "Backend Developer", rewriter, default_lexicon())
    assert len(rewriter.calls) == 1 and rewriter.calls[0][2] is LETTER_TOOL
    assert len(letter.paragraphs) == 2
    assert checks[0].ok and not checks[1].ok
