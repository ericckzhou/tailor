"""Ask Claude to map a resume's LaTeX source onto a draft, quoting the source verbatim.

Only content pieces are sent, each labelled with its id. The answer is
validated as a ``Draft``; whether its quotes really come from the source is
checked afterwards, never trusted.
"""

from __future__ import annotations

from typing import Any, Protocol

from pydantic import ValidationError

from app.importing.draft import Draft
from app.importing.pieces import Piece, blank_comments
from app.rewrite.provider import RewriterError, RewriterTimeout

__all__ = ["ExtractError", "ExtractTimeout", "Extractor", "SYSTEM_PROMPT", "TOOL", "extract_draft", "user_prompt"]


class ExtractError(RuntimeError):
    """Claude could not be reached or answered with something that isn't a draft."""


class ExtractTimeout(ExtractError):
    """Claude did not answer in time."""


class Extractor(Protocol):
    def structured(self, system: str, user: str, tool: dict[str, Any]) -> Any: ...


_QUOTE = {
    "type": "object",
    "properties": {
        "tex": {"type": "string", "description": "An exact substring of the cited pieces, LaTeX included."},
        "src": {"type": "array", "items": {"type": "string"}, "description": "Ids of the pieces it was copied from."},
    },
    "required": ["tex", "src"],
    "additionalProperties": False,
}
_QUOTES = {"type": "array", "items": _QUOTE}
_ENTRY = {
    "type": "object",
    "properties": {
        "title": _QUOTE, "organization": _QUOTE, "location": _QUOTE, "dates": _QUOTE, "url": _QUOTE,
        "items": _QUOTES, "lines": _QUOTES,
    },
    "additionalProperties": False,
}  # fmt: skip
_LINK = {"type": "object", "properties": {"label": _QUOTE, "url": _QUOTE}, "additionalProperties": False}
TOOL: dict[str, Any] = {
    "name": "resume_draft",
    "description": "The resume's content, each value quoted exactly from the source.",
    "input_schema": {
        "type": "object",
        "properties": {
            "header": {
                "type": "object",
                "properties": {
                    "name": _QUOTE, "email": _QUOTE, "phone": _QUOTE, "location": _QUOTE,
                    "links": {"type": "array", "items": _LINK},
                },
                "additionalProperties": False,
            },  # fmt: skip
            "sections": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "kind": {"enum": ["education", "experience", "projects", "skills", "custom"]},
                        "title": _QUOTE,
                        "entries": {"type": "array", "items": _ENTRY},
                    },
                    "required": ["kind"],
                    "additionalProperties": False,
                },
            },
        },
        "required": ["header", "sections"],
        "additionalProperties": False,
    },
}

SYSTEM_PROMPT = """\
You map the content of a LaTeX resume onto structured fields. You never write content: \
every value is a quote.

Each value is {"tex": ..., "src": [...]}:
- "tex" is copied character for character from the source, LaTeX included (keep \\textbf{...}, \\&, \
-- and the like exactly as written). Quote only the value itself, not the command or braces around it.
- "src" lists the ids of the pieces the quote was copied from.

Rules:
- Never reword, translate, fix, abbreviate, merge, split or reorder text inside a quote.
- Never fill in anything the source does not state. Leave a field out when it is absent.
- Map every piece of content exactly once. Do not map layout, separators or commands.

Header: name, email (the address only, without "mailto:"), phone, location, and links \
(label = the text shown, url = the link target as written).

Sections, in source order. "title" is the section heading as written. Entry fields per kind:
- education: organization = school, title = degree, location, dates, lines = details (GPA, coursework, honours).
- experience: title = job title, organization = company, location, dates, lines = one per bullet.
- projects: title = project name, url, items = each technology separately, dates, lines = one per bullet.
- skills: one entry per category; title = category label, items = each skill separately.
- custom: any other section (Leadership, Awards, Publications...): title = heading, \
organization = subheading, location, dates, lines = one per bullet or line.
Use a built-in kind at most once; a second section of the same sort is custom.
"""


def user_prompt(tex: str, pieces: tuple[Piece, ...]) -> str:
    masked = blank_comments(tex)
    lines = [f"[{p.id}] {masked[p.start:p.end]}" for p in pieces if p.kind == "content"]
    return "The resume's content, one piece per block, each starting with its id:\n\n" + "\n\n".join(lines)


def extract_draft(extractor: Extractor, tex: str, pieces: tuple[Piece, ...]) -> Draft:
    try:
        answer = extractor.structured(SYSTEM_PROMPT, user_prompt(tex, pieces), TOOL)
    except RewriterTimeout as exc:
        raise ExtractTimeout(str(exc)) from exc
    except RewriterError as exc:
        raise ExtractError(str(exc)) from exc
    try:
        return Draft.model_validate(answer)
    except ValidationError as exc:
        raise ExtractError("Claude's answer is not a valid draft") from exc
