"""Draft a cover letter with the chosen AI. Opt-in: this is the one AI feature that reads the posting.

Sent: the company, the role, the posting text, an optional instruction, and the
tailored page (bullets with their entry, projects with their tech, education,
skills). Not sent: the candidate's name, contact details or locations; the
greeting, sign-off and header are added locally.

The answer is never trusted as-is: empty paragraphs are dropped, citations of
ids not in the profile are dropped, and every paragraph is fact-checked.
"""

from __future__ import annotations

import json
from typing import Any

from pydantic import ValidationError

from app.letter.check import ParagraphCheck, check_letter
from app.letter.model import MAX_PARAGRAPHS, CoverLetter, LetterParagraph
from app.lexicon import Lexicon
from app.models.resume import Resume
from app.rewrite.provider import Rewriter, RewriterError
from app.tailor.plan import TailorResult

__all__ = [
    "LETTER_TOOL",
    "MAX_INSTRUCTION_CHARS",
    "draft_letter",
    "letter_system_prompt",
    "letter_user_prompt",
    "review_draft",
]

MAX_INSTRUCTION_CHARS = 300

LETTER_TOOL: dict[str, Any] = {
    "name": "submit_cover_letter",
    "description": "Give the cover letter's body paragraphs, each with the ids of the experience it draws on.",
    "input_schema": {
        "type": "object",
        "properties": {
            "paragraphs": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "text": {"type": "string", "description": "One paragraph of plain text."},
                        "evidence": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "Ids of the bullets, projects or education entries this paragraph draws on.",
                        },
                    },
                    "required": ["text", "evidence"],
                },
            }
        },
        "required": ["paragraphs"],
    },
}


def letter_system_prompt() -> str:
    return f"""You write a candidate's cover letter for one job, using only what their resume shows. You never invent experience.

Write the body only: 3 or 4 paragraphs, about 250-350 words in all, first person, plain text. No greeting, no sign-off, no name, no contact details, no date or address; those are added separately.
- Open with the role and why this company and its work appeal, drawn from the posting, in plain words.
- In the middle, connect two or three of the candidate's strongest relevant pieces of work to what the posting asks for.
- Close briefly: what they would bring, and that they would welcome a conversation.

Every claim about the candidate must come from the resume, and each paragraph lists in evidence the ids of the bullets, projects or education entries it draws on:
1. Numbers: only those written in the bullets you cite, exactly as written. No years of experience unless a bullet states them.
2. Technologies: only those named in the cited bullets, the cited projects' tech lists or the skills section. Do not name a technology from the posting that the resume doesn't show, not even to praise the company's use of it.
3. Ownership: never stronger than the cited bullet. Do not say led, managed, mentored, owned, architected, founded or launched unless the cited bullet itself does.
4. No outcomes, users, teams, responsibilities, steps or methods the bullets don't state: say what a bullet says, not how you imagine it was done.
Be specific and direct; avoid filler like "I am writing to express my interest" and avoid exaggeration.
If an instruction is given, follow it as long as it doesn't break these rules.

Answer through the {LETTER_TOOL["name"]} tool."""


def letter_user_prompt(result: TailorResult, posting: str, company: str, role: str, instruction: str = "") -> str:
    resume = result.resume
    bullets = [
        {"id": b.id, "entry": f"{job.title} at {job.company}", "text": b.variants[0].text}
        for job in resume.experience
        for b in job.bullets
    ] + [{"id": b.id, "entry": project.name, "text": b.variants[0].text} for project in resume.projects for b in project.bullets]
    payload: dict[str, Any] = {
        "job": {"company": company, "role": role, "posting": posting},
        "bullets": bullets,
        "projects": [{"id": p.id, "name": p.name, "tech": list(p.tech)} for p in resume.projects],
        "education": [{"id": e.id, "school": e.school, "degree": e.degree} for e in resume.education],
        "skills": [{"label": c.label, "items": list(c.items)} for c in resume.skills],
    }
    if instruction.strip():
        payload["instruction"] = " ".join(instruction.split())
    return json.dumps(payload, indent=2, ensure_ascii=False)


def _citable(resume: Resume) -> set[str]:
    ids = {e.id for e in resume.education}
    for job in resume.experience:
        ids |= {b.id for b in job.bullets if not b.retired}
    for project in resume.projects:
        ids |= {project.id, *(b.id for b in project.bullets if not b.retired)}
    return ids


def review_draft(data: Any, resume: Resume) -> CoverLetter:
    """The AI's answer as a letter: usable paragraphs only, citing only ids in ``resume``."""
    raw = data.get("paragraphs") if isinstance(data, dict) else None
    if not isinstance(raw, list):
        raise RewriterError("the AI service returned an unexpected response")
    citable = _citable(resume)
    paragraphs: list[LetterParagraph] = []
    for item in raw:
        if not (isinstance(item, dict) and isinstance(item.get("text"), str)):
            continue
        evidence = item.get("evidence")
        ids = [i for i in evidence if isinstance(i, str) and i in citable] if isinstance(evidence, list) else []
        try:
            paragraphs.append(LetterParagraph(text=item["text"], evidence=tuple(dict.fromkeys(ids))))
        except ValidationError:
            continue
        if len(paragraphs) == MAX_PARAGRAPHS:
            break
    if not paragraphs:
        raise RewriterError("the AI didn't write a usable letter; try again")
    return CoverLetter(paragraphs=tuple(paragraphs))


def draft_letter(
    result: TailorResult,
    resume: Resume,
    posting: str,
    company: str,
    role: str,
    rewriter: Rewriter,
    lexicon: Lexicon,
    *,
    instruction: str = "",
    terms: dict[str, list[str]] | None = None,
    skills: dict[str, list[str]] | None = None,
) -> tuple[CoverLetter, tuple[ParagraphCheck, ...]]:
    """Ask ``rewriter`` once for a letter about ``result``'s page; return it with each paragraph's check.

    ``resume`` is the whole profile: citations and claims are checked against it.
    """
    answer = rewriter.structured(
        letter_system_prompt(), letter_user_prompt(result, posting, company, role, instruction), LETTER_TOOL
    )
    letter = review_draft(answer, resume)
    checks = check_letter(letter, resume, lexicon, terms=terms, skills=skills, company=company, role=role)
    return letter, checks
