"""Use what the prep agent drafted for a queued job's application questions.

The prep agent drafts answers to the questions the job board lists, before the user opens the
form. When the extension later asks for drafts on that form, a question matching a prepared one
(the same words, ignoring case, spacing, a required-field star and end punctuation) gets the
prepared answer instead of a new one from the AI. Written answers are fact-checked again, since the
application's own term and skill edits can change what the resume backs up; a starred answer is
read from the answer bank as it is now, and dropped when it is no longer starred.
"""

from __future__ import annotations

import re
from collections.abc import Iterable

from app.answers.model import CustomAnswer
from app.letter.check import ParagraphCheck
from app.lexicon import Lexicon
from app.models.resume import Resume
from app.screening.draft import Draft, JobContext, ScreeningQuestion, answer_check

__all__ = ["prepared_drafts", "question_key"]

_TRIM = re.compile(r"^[\s*]+|[\s*?.:!]+$")
_SPACE = re.compile(r"\s+")


def question_key(question: str) -> str:
    """``question`` as compared: lower case, single spaces, no star or end punctuation."""
    return _SPACE.sub(" ", _TRIM.sub("", question)).lower()


def _strings(value: object) -> tuple[str, ...]:
    return tuple(v for v in value if isinstance(v, str)) if isinstance(value, list) else ()


def _prepared(answers: Iterable[object]) -> dict[str, dict]:
    """Prepared answers by question key; the first wins when two questions read the same."""
    found: dict[str, dict] = {}
    for answer in answers:
        if isinstance(answer, dict) and isinstance(answer.get("question"), str) and isinstance(answer.get("text"), str):
            found.setdefault(question_key(answer["question"]), answer)
    return found


def prepared_drafts(
    prep: dict | None,
    questions: Iterable[ScreeningQuestion],
    resume: Resume,
    lexicon: Lexicon,
    job: JobContext,
    *,
    terms: dict[str, list[str]] | None = None,
    skills: dict[str, list[str]] | None = None,
    saved: tuple[CustomAnswer, ...] = (),
) -> dict[str, Draft]:
    """Question id -> the prepared draft for it, for each of ``questions`` the prep answered.

    A prepared answer longer than the field allows is left out, so the AI writes one that fits."""
    known = _prepared((prep or {}).get("answers") or [])
    starred = {question_key(item.question): item for item in saved}
    drafts: dict[str, Draft] = {}
    for question in questions:
        answer = known.get(question_key(question.question))
        if answer is None:
            continue
        text = answer["text"]
        saved_question = answer.get("saved_question") if isinstance(answer.get("saved_question"), str) else ""
        star = starred.get(question_key(saved_question)) if saved_question else None
        if saved_question and star is None:
            continue  # unstarred since the prep: let the AI answer afresh
        if star is not None:
            text = star.answer
        if question.max_chars is not None and len(text) > question.max_chars:
            continue
        reason = answer.get("reason") if isinstance(answer.get("reason"), str) else ""
        if star is not None:
            drafts[question.id] = Draft(question.id, text, (), "", ParagraphCheck(ok=True), star.question)
        elif not text:
            drafts[question.id] = Draft(question.id, "", (), reason or "Only you can answer this one.", ParagraphCheck(ok=True))
        else:
            evidence = _strings(answer.get("evidence"))
            check = answer_check(text, evidence, resume, lexicon, job, terms=terms, skills=skills)
            drafts[question.id] = Draft(question.id, text, evidence, "", check)
    return drafts
