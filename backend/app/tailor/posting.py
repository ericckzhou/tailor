"""Read a job posting: which known technologies it asks for, and how strongly.

Deterministic: terms come from the lexicon only. A term's weight is 1.0 if it
appears anywhere outside a "nice to have" context, 0.5 if it only appears in
one, plus a small bonus for each repeat mention.
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass

from app.lexicon import Lexicon

__all__ = ["MAX_POSTING_CHARS", "PostingTerm", "Posting", "analyze_posting"]

MAX_POSTING_CHARS = 50_000

REQUIRED_WEIGHT = 1.0
OPTIONAL_WEIGHT = 0.5
REPEAT_BONUS = 0.25
MAX_REPEATS = 4

_OPTIONAL = re.compile(
    r"nice[\s-]to[\s-]haves?|preferred|bonus|\ba plus\b|is a plus|desirable|good to have|optional",
    re.IGNORECASE,
)
_REQUIRED = re.compile(
    r"requirements?|required|must[\s-]haves?|qualifications|what you(?:'|’)ll need|you have|responsibilities",
    re.IGNORECASE,
)
_MAX_HEADING_WORDS = 6
_BULLET = re.compile(r"^\s*(?:[-*•·◦▪]|\d+[.)])\s")


@dataclass(frozen=True)
class PostingTerm:
    term: str
    weight: float
    required: bool
    mentions: int


@dataclass(frozen=True)
class Posting:
    terms: tuple[PostingTerm, ...]

    def weight(self, term: str) -> float:
        return next((t.weight for t in self.terms if t.term == term), 0.0)


def _heading_context(line: str, terms: tuple[str, ...]) -> bool | None:
    """True/False if ``line`` is a required/optional section heading, else None.

    A heading is a short, unbulleted line that names no technology.
    """
    if terms or _BULLET.match(line):
        return None
    stripped = line.strip().strip("#*:").strip()
    if not stripped or len(stripped.split()) > _MAX_HEADING_WORDS:
        return None
    if _OPTIONAL.search(stripped):
        return False
    if _REQUIRED.search(stripped):
        return True
    return None


def analyze_posting(text: str, lexicon: Lexicon) -> Posting:
    mentions: Counter[str] = Counter()
    required: set[str] = set()
    section_required = True
    for line in text.splitlines():
        found = lexicon.find(line)
        heading = _heading_context(line, found)
        if heading is not None:
            section_required = heading
            continue
        line_required = section_required and not _OPTIONAL.search(line)
        for term in found:
            mentions[term] += 1
            if line_required:
                required.add(term)

    terms = []
    for term, count in mentions.items():
        base = REQUIRED_WEIGHT if term in required else OPTIONAL_WEIGHT
        weight = round(base * (1 + REPEAT_BONUS * min(count - 1, MAX_REPEATS)), 4)
        terms.append(PostingTerm(term=term, weight=weight, required=term in required, mentions=count))
    return Posting(terms=tuple(sorted(terms, key=lambda t: (-t.weight, t.term))))
