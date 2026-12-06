"""The AI fallback for form fields the extension's own rules could not place.

The model sees each leftover field's label (and its options), plus the list of
saved answers by *name and description only*, and says which saved answer, if
any, the field asks for. It never sees an answer's value, so nothing personal
leaves the machine through this call; the extension fills the values itself.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.answers.model import FIELDS, AnswerBank
from app.rewrite.provider import Rewriter, RewriterError

__all__ = ["FormField", "MatchRequest", "candidate_keys", "match_fields", "match_prompt"]

MAX_FIELDS = 60
MAX_OPTIONS = 50
# Legal yes/no and self-identification answers: a wrong guess puts a false statement in the form,
# so only the extension's own label rules may place them.
RULES_ONLY = frozenset({"work_authorization", "needs_sponsorship", "over_18", "former_employee"})
RULES_ONLY_GROUP = "Voluntary self-identification"

FieldId = Annotated[str, StringConstraints(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_-]+$")]
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]


class FormField(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    id: FieldId
    label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    kind: Literal["text", "textarea", "select", "radio", "checkbox"] = "text"
    options: tuple[Text, ...] = Field(default=(), max_length=MAX_OPTIONS)


class MatchRequest(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    fields: tuple[FormField, ...] = Field(min_length=1, max_length=MAX_FIELDS)


TOOL: dict[str, Any] = {
    "name": "match_fields",
    "description": "Say which saved answer each form field asks for, or null when none fits.",
    "input_schema": {
        "type": "object",
        "properties": {
            "matches": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {"id": {"type": "string"}, "key": {"type": ["string", "null"]}},
                    "required": ["id", "key"],
                },
            }
        },
        "required": ["matches"],
    },
}

SYSTEM = (
    "You help fill in a job application form. For each form field, pick the saved answer whose name and "
    "description ask for the same information, or null when none does. Only pick an answer when the field "
    "clearly asks for it: a yes/no question must ask the same thing. "
    "A free-text essay question matches a custom question only when it asks essentially the same thing. "
    "Never invent keys; use only the keys listed. Answer by calling the tool."
)


def candidate_keys(bank: AnswerBank) -> dict[str, str]:
    """Answer key -> what it holds; custom questions are ``custom:<index>``. Rules-only answers are left out."""
    keys = {
        f.key: f"{f.label}: {f.description}"
        for f in FIELDS
        if f.key not in RULES_ONLY and f.group != RULES_ONLY_GROUP
    }
    for index, item in enumerate(bank.custom):
        keys[f"custom:{index}"] = f"Custom question: {item.question}"
    return keys


def match_prompt(request: MatchRequest, keys: dict[str, str]) -> str:
    lines = ["Saved answers (key - what it holds):"]
    lines += [f"- {key} - {about}" for key, about in keys.items()]
    lines += ["", "Form fields:"]
    for field in request.fields:
        options = f" Options: {' | '.join(field.options)}" if field.options else ""
        lines.append(f"- id={field.id} ({field.kind}) {field.label!r}.{options}")
    return "\n".join(lines)


def match_fields(rewriter: Rewriter, request: MatchRequest, bank: AnswerBank) -> dict[str, str]:
    """Field id -> answer key, for the fields the model placed; unknown ids and keys are dropped."""
    keys = candidate_keys(bank)
    data = rewriter.structured(SYSTEM, match_prompt(request, keys), TOOL)
    matches = data.get("matches") if isinstance(data, dict) else None
    if not isinstance(matches, list):
        raise RewriterError("the AI service returned an unexpected response")
    ids = {f.id for f in request.fields}
    found: dict[str, str] = {}
    for item in matches:
        if not isinstance(item, dict):
            continue
        field_id, key = item.get("id"), item.get("key")
        if isinstance(field_id, str) and field_id in ids and isinstance(key, str) and key in keys:
            found.setdefault(field_id, key)
    return found
