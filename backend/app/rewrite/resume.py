"""Reword every bullet of a tailored resume in one request, then fact-check each.

Opt-in. Sent: the tailored bullets, each with the numbers, technologies and
level of ownership it may claim; the posting's technology terms; and the role
title. Not sent: the posting text, contact details, or anything else.

Nothing is saved. Each wording is checked against its own bullet's claims; one
that adds a number, a technology or a bigger role is marked not ok, and the
user's approved wording is used for that bullet instead.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from app.lexicon import Lexicon
from app.models.resume import Bullet
from app.profile.variants import WordingError, normalize_wording
from app.rewrite.prompt import RewriteRequest, build_request, scope_rule
from app.rewrite.provider import Rewriter, RewriterError
from app.tailor.factcheck import Violation, check_wording
from app.tailor.posting import Posting

__all__ = [
    "MAX_BULLETS",
    "RESUME_TOOL",
    "ResumeRequest",
    "Reworded",
    "build_resume_request",
    "parse_resume_rewrites",
    "resume_system_prompt",
    "resume_user_prompt",
    "reword_resume",
]

MAX_BULLETS = 40

RESUME_TOOL: dict[str, Any] = {
    "name": "submit_resume_rewrites",
    "description": "Submit one reworded version of every bullet.",
    "input_schema": {
        "type": "object",
        "properties": {
            "rewrites": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string", "description": "The bullet's id, exactly as given."},
                        "text": {"type": "string", "description": "The reworded bullet."},
                    },
                    "required": ["id", "text"],
                },
            }
        },
        "required": ["rewrites"],
    },
}


@dataclass(frozen=True)
class ResumeRequest:
    role: str | None
    focus: tuple[str, ...]
    bullets: tuple[tuple[str, RewriteRequest], ...]


@dataclass(frozen=True)
class Reworded:
    bullet_id: str
    original: str
    text: str
    ok: bool  # passes fact-check and differs from the original
    violations: tuple[Violation, ...] = ()
    error: str | None = None


def build_resume_request(bullets: tuple[Bullet, ...], posting: Posting | None, role: str | None) -> ResumeRequest:
    focus = tuple(t.term for t in posting.terms) if posting else ()
    return ResumeRequest(
        role=role,
        focus=focus,
        bullets=tuple((b.id, build_request(b, focus, 1)) for b in bullets),
    )


def resume_system_prompt(request: ResumeRequest) -> str:
    return f"""You reword the bullets of one resume so it reads well for a specific job. You never change the facts.

Each bullet comes with its own limits. Hard rules for every bullet, all mandatory:
1. Use only what that bullet's original text says. Do not add numbers, technologies, tools, team sizes, users, outcomes or responsibilities, and never move facts between bullets.
2. The only numbers you may write are that bullet's numbers_allowed, exactly as written. You may leave any out.
3. The only technologies, languages, frameworks or tools you may name are that bullet's technologies_allowed. You may leave any out.
4. Follow that bullet's ownership rule.
5. One sentence in the past tense, starting with an action verb, no "I", at most max_chars characters.
6. Plain text only. You may bold a few key words with **double asterisks**; no other formatting, no LaTeX, no backslashes, no links.

Make the resume read well as a whole: lead each bullet with what the job cares about (its emphasize terms, then job_focus), and vary the opening verbs across bullets.
Return exactly one rewrite per bullet, with its id unchanged, through the {RESUME_TOOL["name"]} tool."""


def resume_user_prompt(request: ResumeRequest) -> str:
    payload = {
        "target_role": request.role,
        "job_focus": list(request.focus),
        "bullets": [
            {
                "id": bullet_id,
                "text": r.text,
                "numbers_allowed": list(r.metrics),
                "technologies_allowed": list(r.tech),
                "ownership": scope_rule(r.scope),
                "max_chars": r.max_chars,
                "emphasize": list(r.focus),
            }
            for bullet_id, r in request.bullets
        ],
    }
    return json.dumps(payload, indent=2, ensure_ascii=False)


def parse_resume_rewrites(data: Any) -> dict[str, str]:
    """``{"rewrites": [{"id", "text"}, ...]}`` -> ``{id: text}``, first answer per id."""
    rewrites = data.get("rewrites") if isinstance(data, dict) else None
    if not isinstance(rewrites, list):
        raise RewriterError("the AI service returned an unexpected response")
    found: dict[str, str] = {}
    for item in rewrites:
        if not (isinstance(item, dict) and isinstance(item.get("id"), str) and isinstance(item.get("text"), str)):
            raise RewriterError("the AI service returned an unexpected response")
        found.setdefault(item["id"], item["text"])
    return found


def _review(bullet: Bullet, raw: str | None, lexicon: Lexicon) -> Reworded:
    original = bullet.variants[0].text
    if raw is None or not raw.strip():
        return Reworded(bullet.id, original, original, ok=False, error="Claude did not reword this bullet")
    try:
        text = normalize_wording(raw)
    except WordingError as exc:
        return Reworded(bullet.id, original, " ".join(raw.split()), ok=False, error=str(exc))
    if text == original:
        return Reworded(bullet.id, original, text, ok=False, error="Claude kept the wording as it was")
    violations = check_wording(bullet, text, lexicon)
    return Reworded(bullet.id, original, text, ok=not violations, violations=violations)


def reword_resume(
    bullets: tuple[Bullet, ...],
    posting: Posting | None,
    role: str | None,
    rewriter: Rewriter,
    lexicon: Lexicon,
) -> tuple[Reworded, ...]:
    """One fact-checked rewording per bullet, in the order given."""
    if len(bullets) > MAX_BULLETS:
        raise ValueError(f"can reword at most {MAX_BULLETS} bullets at once")
    request = build_resume_request(bullets, posting, role)
    answer = rewriter.structured(resume_system_prompt(request), resume_user_prompt(request), RESUME_TOOL)
    texts = parse_resume_rewrites(answer)
    return tuple(_review(b, texts.get(b.id), lexicon) for b in bullets)
