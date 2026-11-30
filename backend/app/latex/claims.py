"""Derive fact-check claims from a bullet's plain text.

Claims are what a bullet asserts: every number it states, every technology it
names, and the level of ownership its leading verb implies. Tailored wordings
are later checked against these claims, so derivation is deterministic.
"""

from __future__ import annotations

import re

from app.lexicon import Lexicon
from app.models.resume import Claim, MetricClaim, ScopeClaim, ScopeLevel, TechClaim

__all__ = ["SCOPE_VERBS", "derive_claims", "extract_metrics", "infer_scope"]

# A number not glued to a preceding word ("x86", "v2" and "3.12" stay whole or
# are skipped), with an optional sign/currency and a unit-like suffix.
_METRIC_RE = re.compile(
    r"(?:(?<![^\s(])[+\-])?"  # sign only at the start of a word
    r"\$?"
    r"(?<![\w.,])"
    r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?"
    r"(?:%|\+|[xX](?![A-Za-z])|[kKmMbB](?![A-Za-z]))?"
)

_LED = frozenset({"led", "managed", "mentored", "directed", "headed", "supervised", "coached"})
_OWNED = frozenset({"owned", "architected", "founded", "spearheaded", "launched", "established", "championed"})
_CONTRIBUTED = frozenset(
    {"contributed", "assisted", "helped", "supported", "participated", "collaborated", "aided"}
)
# Leading verbs that imply each non-default level ("built" is everything else).
SCOPE_VERBS: dict[ScopeLevel, frozenset[str]] = {"led": _LED, "owned": _OWNED, "contributed": _CONTRIBUTED}


def extract_metrics(plain: str) -> tuple[str, ...]:
    return tuple(m.group(0) for m in _METRIC_RE.finditer(plain))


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


def derive_claims(bullet_id: str, plain: str, lexicon: Lexicon) -> tuple[Claim, ...]:
    metrics = tuple(
        MetricClaim(id=f"{bullet_id}.m{i}", value=value)
        for i, value in enumerate(extract_metrics(plain), start=1)
    )
    tech_values = lexicon.find(plain)
    tech = (TechClaim(id=f"{bullet_id}.t1", values=tech_values),) if tech_values else ()
    scope = (ScopeClaim(id=f"{bullet_id}.s1", level=infer_scope(plain)),)
    return (*metrics, *tech, *scope)
