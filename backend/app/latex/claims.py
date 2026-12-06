"""Derive fact-check claims from a bullet's plain text.

Claims are what a bullet asserts: every number it states (in digits or in words),
every technology it names, and the level of ownership its leading verb implies. Tailored wordings
are later checked against these claims, so derivation is deterministic. Number words are checked on
bullet rewordings only: a letter's "two years" or "double down" is ordinary prose.
"""

from __future__ import annotations

import re

from app.lexicon import Lexicon
from app.models.resume import Claim, MetricClaim, ScopeClaim, ScopeLevel, TechClaim

__all__ = ["SCOPE_VERBS", "derive_claims", "extract_metrics", "infer_scope", "number_words", "stated_scope"]

# A number not glued to a preceding word ("x86", "v2" and "3.12" stay whole or
# are skipped), with an optional sign/currency and a unit-like suffix.
_METRIC_RE = re.compile(
    r"(?:(?<![^\s(])[+\-])?"  # sign only at the start of a word
    r"\$?"
    r"(?<![\w.,])"
    r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?"
    r"(?:%|\+|[xX](?![A-Za-z])|[kKmMbB](?![A-Za-z]))?"
)
# Numbers written as words state a figure just as digits do ("doubled", "five engineers").
# "one" is left out: "one of the", "no one" are rarely a claimed figure.
_NUMBER_WORD_RE = re.compile(
    r"\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|"
    r"sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|"
    r"hundreds?|thousands?|millions?|billions?|dozens?|half|twice|"
    r"doubl(?:e|ed|es|ing)|tripl(?:e|ed|es|ing)|quadrupl(?:e|ed|es|ing)|"
    r"(?:two|three|four|five|six|seven|eight|nine|ten)fold)\b",
    re.IGNORECASE,
)
_PLURALS = frozenset({"hundreds", "thousands", "millions", "billions", "dozens"})
_WORD_RE = re.compile(r"[a-z]+")

_LED = frozenset({"led", "managed", "mentored", "directed", "headed", "supervised", "coached"})
_OWNED = frozenset({"owned", "architected", "founded", "spearheaded", "launched", "established", "championed"})
_CONTRIBUTED = frozenset(
    {"contributed", "assisted", "helped", "supported", "participated", "collaborated", "aided"}
)
# Leading verbs that imply each non-default level ("built" is everything else).
SCOPE_VERBS: dict[ScopeLevel, frozenset[str]] = {"led": _LED, "owned": _OWNED, "contributed": _CONTRIBUTED}


def extract_metrics(plain: str) -> tuple[str, ...]:
    """Every number ``plain`` states in digits, as written."""
    return tuple(m.group(0) for m in _METRIC_RE.finditer(plain))


def _number_word(word: str) -> str:
    word = word.lower()
    if word == "twice":
        return "double"
    for stem in ("doubl", "tripl", "quadrupl"):
        if word.startswith(stem):
            return f"{stem}e"  # "doubled" and "doubling" state the same figure
    return word.removesuffix("s") if word in _PLURALS else word


def number_words(plain: str) -> tuple[str, ...]:
    """Every number ``plain`` states in words, in one form per figure ("Doubled" -> "double")."""
    return tuple(_number_word(m.group(0)) for m in _NUMBER_WORD_RE.finditer(plain))


def infer_scope(plain: str) -> ScopeLevel:
    words = plain.split(maxsplit=1)
    verb = words[0].lower().strip(",.;:") if words else ""
    if verb in _LED:
        return "led"
    if verb in _OWNED:
        return "owned"
    if verb in _CONTRIBUTED:
        return "contributed"
    return "built"


def stated_scope(plain: str, *, backed: str = "") -> ScopeLevel:
    """The ownership a wording implies: its leading verb's, raised by a "led" or "owned" verb anywhere
    in it ("Built X and led a team"). Words already in ``backed`` (the bullet's own text) don't raise it."""
    lead = infer_scope(plain)
    if lead == "led":
        return lead
    words = set(_WORD_RE.findall(plain.lower())) - set(_WORD_RE.findall(backed.lower()))
    if words & _LED:
        return "led"
    if lead != "owned" and words & _OWNED:
        return "owned"
    return lead


def derive_claims(bullet_id: str, plain: str, lexicon: Lexicon) -> tuple[Claim, ...]:
    metrics = tuple(
        MetricClaim(id=f"{bullet_id}.m{i}", value=value)
        for i, value in enumerate((*extract_metrics(plain), *number_words(plain)), start=1)
    )
    tech_values = lexicon.find(plain)
    tech = (TechClaim(id=f"{bullet_id}.t1", values=tech_values),) if tech_values else ()
    scope = (ScopeClaim(id=f"{bullet_id}.s1", level=infer_scope(plain)),)
    return (*metrics, *tech, *scope)
