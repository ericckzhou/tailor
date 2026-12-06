"""Draft answers to an application form's screening questions with the chosen AI.

Sent: the questions, the company and role, the posting when one is known, and the
profile's experience (live bullets with their job title and employer, projects with
their tech, schools and degrees, skills). Not sent: the candidate's name, contact
details, locations, or any saved answer. The questions the user starred (saved with an
answer) are sent without their answers: the model says when a form question asks the same
thing as one, and that saved answer is used word for word.

The answer is never trusted as-is: unknown question ids and citations are dropped,
and every draft is fact-checked like a cover-letter paragraph. A question the
resume can't answer (availability, salary, a yes/no the user must decide) comes
back with no text and the model's reason, so the user answers it themselves.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.answers.model import CustomAnswer
from app.letter.check import ParagraphCheck, check_passage
from app.lexicon import Lexicon
from app.models.resume import Resume
from app.rewrite.provider import Rewriter, RewriterError
from app.tailor.factcheck import Violation

__all__ = [
    "ANSWERS_TOOL",
    "ANSWER_SUBJECT",
    "MAX_ANSWER_CHARS",
    "MAX_QUESTIONS",
    "Draft",
    "JobContext",
    "ScreeningQuestion",
    "answer_check",
    "draft_answers",
    "review_answers",
    "screening_system_prompt",
    "screening_user_prompt",
]

MAX_QUESTIONS = 12
MAX_ANSWER_CHARS = 2000  # what the answer bank keeps; longer drafts are shown as over the limit
MAX_EVIDENCE = 12
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

ANSWER_SUBJECT = "the experience this answer cites"
# Statements only the candidate can make (the prompt asks the AI to leave these questions empty).
_PERSONAL = re.compile(
    r"\b(authori[sz]ed to work|work (authori[sz]ation|permit)|(need|require)\w* (visa )?sponsorship|visa (sponsorship|status)"
    r"|citizen(ship)?|permanent resident|green card|(my|expected|desired) (salary|compensation)|salary (expectation|range)"
    r"|(start|begin|join) (immediately|right away)|available to start|start date|notice period"
    r"|(willing|open|happy) to relocate|relocating to)\b",
    re.IGNORECASE,
)

FieldId = Annotated[str, StringConstraints(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_-]+$")]


class ScreeningQuestion(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    id: FieldId
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    kind: Literal["text", "textarea"] = "textarea"
    # The field's own limit (``maxlength``), when it has one.
    max_chars: int | None = Field(default=None, ge=1, le=MAX_ANSWER_CHARS * 5)


@dataclass(frozen=True)
class JobContext:
    company: str = ""
    role: str = ""
    posting: str = ""


@dataclass(frozen=True)
class Draft:
    id: str
    text: str  # "" when the model left the question for the user
    evidence: tuple[str, ...]
    reason: str  # why it was left, when it was
    check: ParagraphCheck
    saved_question: str = ""  # the starred question whose saved answer this is, word for word


ANSWERS_TOOL: dict[str, Any] = {
    "name": "submit_answers",
    "description": "Give a draft answer to each question, with the ids of the experience it draws on.",
    "input_schema": {
        "type": "object",
        "properties": {
            "answers": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string", "description": "The question's id."},
                        "text": {
                            "type": "string",
                            "description": "The answer, plain text; empty when the resume can't answer it.",
                        },
                        "evidence": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "Ids of the bullets, projects or education entries the answer draws on.",
                        },
                        "reason": {
                            "type": "string",
                            "description": "When text is empty: what the candidate must decide or supply themselves.",
                        },
                        "same_as": {
                            "type": "integer",
                            "description": "The n of the saved question this one asks the same thing as; leave text empty.",
                        },
                    },
                    "required": ["id", "text", "evidence"],
                },
            }
        },
        "required": ["answers"],
    },
}


def screening_system_prompt() -> str:
    return f"""You draft a job candidate's answers to the free-text questions on one application form, using only what their resume shows. You never invent experience.

For each question, write the answer in the first person, plain text, ready to paste. Keep it as short as the question allows: one to three sentences for a short question, at most about 150 words for an essay question, and always within the question's max_chars when given. No greeting, no sign-off, no name or contact details.
- Answer what was asked, directly, and tie it to the posting where that helps.
- Questions about experience: draw on the most relevant bullets and projects.
- "Why this company / role": draw on what the posting says about the work, and connect it to the candidate's experience.

Every claim about the candidate must come from the resume, and each answer lists in evidence the ids of the bullets, projects or education entries it draws on:
1. Numbers: only those written in the bullets you cite, exactly as written. No years of experience unless a bullet states them.
2. Technologies: only those named in the cited bullets, the cited projects' tech lists or the skills section. Do not claim a technology from the posting that the resume doesn't show.
3. Ownership: never stronger than the cited bullet. Do not say led, managed, mentored, owned, architected, founded or launched unless the cited bullet itself does.
4. No outcomes, users, teams, responsibilities, steps or methods the bullets don't state.

Leave text empty and say why in reason when only the candidate can answer: availability, start dates, salary, location or relocation, work authorization or sponsorship, yes/no or consent questions, personal preferences, references, or anything the resume doesn't show (for example years with a tool the bullets don't state). Never guess these.
Be specific and plain; avoid filler and exaggeration.

saved_questions, when given, are questions the candidate has already answered. When a question asks the same thing as one of them, even in other words ("Why us?" and "Why do you want to work here?"), set same_as to that saved question's n and leave text empty: their own answer is used. Only when it truly asks the same thing; a narrower or different question gets its own answer.

Answer through the {ANSWERS_TOOL["name"]} tool, one entry per question id."""


def _wording(bullet: Any) -> str:
    return next((v.text for v in bullet.variants if v.id == bullet.preferred), bullet.variants[0].text)


def screening_user_prompt(
    questions: tuple[ScreeningQuestion, ...],
    resume: Resume,
    job: JobContext,
    saved: tuple[CustomAnswer, ...] = (),
) -> str:
    bullets = [
        {"id": b.id, "entry": f"{entry.title} at {entry.company}", "text": _wording(b)}
        for entry in resume.experience
        for b in entry.bullets
        if not b.retired
    ] + [
        {"id": b.id, "entry": project.name, "text": _wording(b)}
        for project in resume.projects
        for b in project.bullets
        if not b.retired
    ]
    payload: dict[str, Any] = {
        "job": {"company": job.company, "role": job.role, "posting": job.posting or "(not available)"},
        "questions": [
            {"id": q.id, "question": q.question, **({"max_chars": q.max_chars} if q.max_chars else {})}
            for q in questions
        ],
        "bullets": bullets,
        "projects": [{"id": p.id, "name": p.name, "tech": list(p.tech)} for p in resume.projects],
        "education": [{"id": e.id, "school": e.school, "degree": e.degree} for e in resume.education],
        "skills": [{"label": c.label, "items": list(c.items)} for c in resume.skills],
    }
    if saved:
        payload["saved_questions"] = [{"n": n, "question": item.question} for n, item in enumerate(saved)]
    return json.dumps(payload, indent=2, ensure_ascii=False)


def clean_answer(text: str) -> str:
    """Plain text: control characters and ``**`` dropped, spaces collapsed, paragraphs kept."""
    text = _CONTROL.sub("", text.replace("\r\n", "\n").replace("**", ""))
    paragraphs = (" ".join(p.split()) for p in re.split(r"\n\s*\n", text))
    return "\n\n".join(p for p in paragraphs if p)


@dataclass(frozen=True)
class _Raw:
    text: str
    evidence: tuple[str, ...]
    reason: str
    same_as: int | None = None


def _saved_index(value: Any, count: int) -> int | None:
    """``value`` when it numbers one of ``count`` saved questions (a bool is not a number here)."""
    if isinstance(value, int) and not isinstance(value, bool) and 0 <= value < count:
        return value
    return None


def review_answers(data: Any, questions: tuple[ScreeningQuestion, ...], saved_count: int = 0) -> dict[str, _Raw]:
    """The model's answers by question id: known ids only, text cleaned, evidence as given (checked later),
    and ``same_as`` kept only when it numbers a saved question."""
    raw = data.get("answers") if isinstance(data, dict) else None
    if not isinstance(raw, list):
        raise RewriterError("the AI service returned an unexpected response")
    ids = {q.id for q in questions}
    found: dict[str, _Raw] = {}
    for item in raw:
        if not isinstance(item, dict):
            continue
        qid, text = item.get("id"), item.get("text")
        if not (isinstance(qid, str) and qid in ids and qid not in found and isinstance(text, str)):
            continue
        evidence = item.get("evidence")
        cited = [i for i in evidence if isinstance(i, str)] if isinstance(evidence, list) else []
        reason = item.get("reason") if isinstance(item.get("reason"), str) else ""
        text = clean_answer(text)[: MAX_ANSWER_CHARS * 2]
        same_as = _saved_index(item.get("same_as"), saved_count)
        found[qid] = _Raw(text, tuple(dict.fromkeys(cited))[:MAX_EVIDENCE], " ".join(reason.split())[:300], same_as)
    return found


def answer_check(
    text: str,
    evidence: tuple[str, ...],
    resume: Resume,
    lexicon: Lexicon,
    job: JobContext,
    *,
    terms: dict[str, list[str]] | None = None,
    skills: dict[str, list[str]] | None = None,
) -> ParagraphCheck:
    """``text`` checked against the resume, and failed when it speaks for the candidate on
    authorization, sponsorship, start date, salary or relocation."""
    check = check_passage(
        text, evidence, resume, lexicon, terms=terms, skills=skills,
        company=job.company, role=job.role, subject=ANSWER_SUBJECT,
    )  # fmt: skip
    said = dict.fromkeys(m.group(0).lower() for m in _PERSONAL.finditer(text))
    if not said:
        return check
    found = tuple(Violation("personal", s, f'says "{s}": only you can answer that') for s in said)
    return ParagraphCheck(ok=False, violations=check.violations + found, unknown_evidence=check.unknown_evidence)


def _missing(question: ScreeningQuestion) -> Draft:
    return Draft(question.id, "", (), "The AI didn't answer this one.", ParagraphCheck(ok=True))


def check_draft(
    question: ScreeningQuestion,
    raw: _Raw,
    resume: Resume,
    lexicon: Lexicon,
    job: JobContext,
    *,
    terms: dict[str, list[str]] | None = None,
    skills: dict[str, list[str]] | None = None,
    saved: tuple[CustomAnswer, ...] = (),
) -> Draft:
    if raw.same_as is not None:  # the user's own words: nothing to fact-check
        item = saved[raw.same_as]
        return Draft(question.id, item.answer, (), "", ParagraphCheck(ok=True), item.question)
    if not raw.text:
        return Draft(question.id, "", (), raw.reason or "Only you can answer this one.", ParagraphCheck(ok=True))
    check = answer_check(raw.text, raw.evidence, resume, lexicon, job, terms=terms, skills=skills)
    return Draft(question.id, raw.text, raw.evidence, "", check)


def draft_answers(
    questions: tuple[ScreeningQuestion, ...],
    resume: Resume,
    job: JobContext,
    rewriter: Rewriter,
    lexicon: Lexicon,
    *,
    terms: dict[str, list[str]] | None = None,
    skills: dict[str, list[str]] | None = None,
    saved: tuple[CustomAnswer, ...] = (),
) -> tuple[Draft, ...]:
    """Ask ``rewriter`` once for every question; one checked draft per question, in order. A question
    the model matches to one of the ``saved`` (starred) questions gets that saved answer."""
    user = screening_user_prompt(questions, resume, job, saved)
    data = rewriter.structured(screening_system_prompt(), user, ANSWERS_TOOL)
    answers = review_answers(data, questions, len(saved))
    if not any(a.text or a.reason or a.same_as is not None for a in answers.values()):
        raise RewriterError("the AI didn't draft any answers; try again")
    return tuple(
        check_draft(q, answers[q.id], resume, lexicon, job, terms=terms, skills=skills, saved=saved)
        if q.id in answers
        else _missing(q)
        for q in questions
    )
