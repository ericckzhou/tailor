"""A cover letter: a greeting, body paragraphs and a sign-off line.

Each paragraph lists the ids of the bullets, projects or education entries
that back what it says (``evidence``), so it can be fact-checked like a
bullet wording. Text is plain: whitespace is collapsed and ``**`` is dropped.
The candidate's name and contact details are never part of the letter; they
come from the profile when it is rendered.
"""

from __future__ import annotations

import re
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

from app.models.resume import ID_PATTERN

__all__ = [
    "MAX_PARAGRAPHS",
    "MAX_PARAGRAPH_CHARS",
    "CoverLetter",
    "LetterParagraph",
    "normalize_paragraph",
]

MAX_PARAGRAPHS = 8
MAX_PARAGRAPH_CHARS = 1500
MAX_EVIDENCE = 12
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_LINE_BREAK = re.compile(r"[\r\n]")


def normalize_paragraph(text: str) -> str:
    """One paragraph of plain text: whitespace collapsed, ``**`` dropped."""
    if _CONTROL.search(text):
        raise ValueError("must not contain control characters")
    cleaned = " ".join(text.replace("**", "").split())
    if not cleaned:
        raise ValueError("must not be empty")
    return cleaned


def _single_line(text: str) -> str:
    if _CONTROL.search(text) or _LINE_BREAK.search(text):
        raise ValueError("must be a single line of text")
    return text


def _paragraph(text: str) -> str:
    cleaned = normalize_paragraph(text)
    if len(cleaned) > MAX_PARAGRAPH_CHARS:
        raise ValueError(f"must be at most {MAX_PARAGRAPH_CHARS} characters")
    return cleaned


ParagraphText = Annotated[str, StringConstraints(max_length=MAX_PARAGRAPH_CHARS * 2), AfterValidator(_paragraph)]
Line = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200), AfterValidator(_single_line)]
EvidenceId = Annotated[str, StringConstraints(pattern=ID_PATTERN, max_length=200)]


class LetterParagraph(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    text: ParagraphText
    evidence: tuple[EvidenceId, ...] = Field(default=(), max_length=MAX_EVIDENCE)


class CoverLetter(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    greeting: Line = "Dear Hiring Manager,"
    paragraphs: tuple[LetterParagraph, ...] = Field(min_length=1, max_length=MAX_PARAGRAPHS)
    closing: Line = "Sincerely,"
