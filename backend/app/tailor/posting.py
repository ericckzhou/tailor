"""Read a job posting: which known technologies it asks for, and how strongly.

Deterministic: terms come from the lexicon only. A term's weight is 1.0 if it
appears anywhere outside a "nice to have" context, 0.5 if it only appears in
one, plus a small bonus for each repeat mention.

Years of experience the posting asks for ("3+ years with Python", "5 years of
experience") are read too. Each names the first technology after the number,
if any; a range ("3-5 years") asks for its lower bound.
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass

from app.lexicon import Lexicon

__all__ = ["MAX_POSTING_CHARS", "PostingTerm", "Posting", "YearsAsked", "analyze_posting"]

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

_NUMBER_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
}  # fmt: skip
_NUMBER = r"\d{1,2}(?:\.\d)?|" + "|".join(_NUMBER_WORDS)
# "3+ years", "3-5 years", "2 to 4 years", "three or more years", "minimum of 5 yrs"
_YEARS = re.compile(
    rf"(?<![\w.])({_NUMBER})\s*(?:\+|(?:-|–|to)\s*(?:{_NUMBER})|or more)?\s*\+?\s*(?:years?|yrs?)\b(?!\s+ago)",
    re.IGNORECASE,
)
_EXPERIENCE = re.compile(r"experience|expérience", re.IGNORECASE)
MAX_YEARS = 30


@dataclass(frozen=True)
class PostingTerm:
    term: str
    weight: float
    required: bool
    mentions: int


@dataclass(frozen=True)
class YearsAsked:
    years: float
    term: str | None  # the technology the years are with; None for experience in general
    required: bool
    text: str  # the posting line that asks for it


@dataclass(frozen=True)
class Posting:
    terms: tuple[PostingTerm, ...]
    years: tuple[YearsAsked, ...] = ()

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


def _number(text: str) -> float:
    return float(_NUMBER_WORDS.get(text.lower(), text))


def _years_asked(line: str, lexicon: Lexicon, required: bool) -> YearsAsked | None:
    """What ``line`` asks for in years of experience, if anything.

    The years must be followed by a technology or the word "experience", so
    "founded 10 years ago" or "grew 3x in 2 years" is not a requirement.
    """
    match = _YEARS.search(line)
    if match is None:
        return None
    years = _number(match.group(1))
    if not 0 < years <= MAX_YEARS:
        return None
    rest = line[match.end() :]
    found = lexicon.find(rest)
    if not found and not _EXPERIENCE.search(rest):
        return None
    return YearsAsked(years=years, term=found[0] if found else None, required=required, text=line.strip())


def _merge_years(asked: list[YearsAsked]) -> tuple[YearsAsked, ...]:
    """One requirement per technology (or general experience), the highest asked; first-seen order."""
    kept: dict[str | None, YearsAsked] = {}
    for item in asked:
        current = kept.get(item.term)
        if current is None:
            kept[item.term] = item
        elif (item.required, item.years) > (current.required, current.years):
            kept[item.term] = item
    return tuple(kept.values())


def analyze_posting(text: str, lexicon: Lexicon) -> Posting:
    mentions: Counter[str] = Counter()
    required: set[str] = set()
    asked: list[YearsAsked] = []
    section_required = True
    for line in text.splitlines():
        found = lexicon.find(line)
        heading = _heading_context(line, found)
        if heading is not None:
            section_required = heading
            continue
        line_required = section_required and not _OPTIONAL.search(line)
        if (years := _years_asked(line, lexicon, line_required)) is not None:
            asked.append(years)
        for term in found:
            mentions[term] += 1
            if line_required:
                required.add(term)

    terms = []
    for term, count in mentions.items():
        base = REQUIRED_WEIGHT if term in required else OPTIONAL_WEIGHT
        weight = round(base * (1 + REPEAT_BONUS * min(count - 1, MAX_REPEATS)), 4)
        terms.append(PostingTerm(term=term, weight=weight, required=term in required, mentions=count))
    return Posting(terms=tuple(sorted(terms, key=lambda t: (-t.weight, t.term))), years=_merge_years(asked))
