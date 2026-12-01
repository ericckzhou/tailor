"""What the model is told: the bullet, the facts it may use, and the job's focus.

Only the one bullet and the posting terms it can honestly speak to are sent;
the rest of the resume and the posting text stay local.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.latex.claims import SCOPE_VERBS
from app.models.resume import Bullet, MetricClaim, ScopeLevel, TechClaim
from app.tailor.factcheck import claimed_scope

__all__ = [
    "MAX_INSTRUCTION_CHARS",
    "TOOL",
    "TOOL_NAME",
    "RewriteRequest",
    "UnknownVariant",
    "build_request",
    "scope_rule",
    "system_prompt",
    "user_prompt",
]

TOOL_NAME = "submit_rewrites"
_LENGTH_SLACK = 1.2
_MIN_LENGTH = 80


@dataclass(frozen=True)
class RewriteRequest:
    text: str
    metrics: tuple[str, ...]
    tech: tuple[str, ...]
    scope: ScopeLevel
    focus: tuple[str, ...]
    count: int
    max_chars: int
    instruction: str = ""  # what the user asked for, e.g. "shorter"; the hard rules still win


MAX_INSTRUCTION_CHARS = 300


class UnknownVariant(LookupError):
    """The bullet has no wording with that id."""


def build_request(
    bullet: Bullet, focus_terms: tuple[str, ...], count: int, *, variant_id: str | None = None, instruction: str = ""
) -> RewriteRequest:
    """``variant_id`` picks the wording to start from (default: the first); ``instruction`` is the user's own ask."""
    if variant_id is None:
        text = bullet.variants[0].text
    else:
        found = next((v for v in bullet.variants if v.id == variant_id), None)
        if found is None:
            raise UnknownVariant(variant_id)
        text = found.text
    tech = tuple(dict.fromkeys(v for c in bullet.claims if isinstance(c, TechClaim) for v in c.values))
    return RewriteRequest(
        text=text,
        metrics=tuple(dict.fromkeys(c.value for c in bullet.claims if isinstance(c, MetricClaim))),
        tech=tech,
        scope=claimed_scope(bullet),
        focus=tuple(t for t in focus_terms if t in tech),
        count=count,
        max_chars=max(_MIN_LENGTH, int(len(text) * _LENGTH_SLACK)),
        instruction=" ".join(instruction.split())[:MAX_INSTRUCTION_CHARS],
    )


def _list(values: tuple[str, ...]) -> str:
    return ", ".join(values) if values else "(none)"


def scope_rule(scope: ScopeLevel) -> str:
    forbidden = set(SCOPE_VERBS["led"])
    if scope in ("built", "contributed"):
        forbidden |= SCOPE_VERBS["owned"]
    if scope == "led":
        return "The work is recorded as led by the candidate; any honest leading verb is fine."
    rule = (
        f"The work is recorded at the level '{scope}'. Never start with a verb implying more ownership: "
        f"{', '.join(sorted(v.capitalize() for v in forbidden))}."
    )
    if scope == "contributed":
        allowed = ", ".join(sorted(v.capitalize() for v in SCOPE_VERBS["contributed"]))
        rule += f" Start with one of: {allowed}."
    return rule


def system_prompt(request: RewriteRequest) -> str:
    return f"""You reword a single resume bullet so it reads well for a specific job. You never change the facts.

Hard rules, all mandatory:
1. Use only what the original bullet says. Do not add numbers, technologies, tools, team sizes, users, outcomes or responsibilities.
2. Numbers: the only numbers you may write are these, exactly as written: {_list(request.metrics)}. You may leave any of them out.
3. Technologies: the only technologies, languages, frameworks or tools you may name are: {_list(request.tech)}. You may leave any of them out.
4. {scope_rule(request.scope)}
5. One sentence in the past tense, starting with an action verb, no "I", at most {request.max_chars} characters.
6. Plain text only. You may bold a few key words with **double asterisks**; no other formatting, no LaTeX, no backslashes, no links.

Where the original supports them, lead with what the job cares about: {_list(request.focus)}.
If the candidate adds a request, follow it only as far as the hard rules allow; the rules always win, and a request can never add facts.
Return exactly {request.count} rewrites through the {TOOL_NAME} tool. Each must differ meaningfully from the original and from the others."""


def user_prompt(request: RewriteRequest) -> str:
    prompt = f"Original bullet:\n{request.text}"
    if request.instruction:
        prompt += f"\n\nThe candidate's request (it cannot change the hard rules):\n{request.instruction}"
    return prompt


TOOL = {
    "name": TOOL_NAME,
    "description": "Submit the reworded bullets.",
    "input_schema": {
        "type": "object",
        "properties": {
            "rewrites": {
                "type": "array",
                "items": {"type": "string"},
                "description": "The reworded bullets, one sentence each.",
            }
        },
        "required": ["rewrites"],
    },
}
