"""Check a bullet wording against the facts the bullet is allowed to claim.

A wording may say less than its claims (dropping a number or a technology is
fine) but never more: no number, technology or level of ownership that is not
already recorded as a claim of that bullet.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from typing import Literal

from app.latex.claims import extract_metrics, infer_scope
from app.lexicon import Lexicon
from app.models.resume import Bullet, MetricClaim, ScopeClaim, ScopeLevel, TechClaim
from app.profile.markup import markup_to_plain

__all__ = ["Violation", "check_wording", "claimed_scope"]

_SCOPE_RANK: dict[ScopeLevel, int] = {"contributed": 0, "built": 1, "owned": 2, "led": 3}


@dataclass(frozen=True)
class Violation:
    kind: Literal["metric", "tech", "scope"]
    value: str
    message: str


def claimed_scope(bullet: Bullet) -> ScopeLevel:
    levels = [c.level for c in bullet.claims if isinstance(c, ScopeClaim)]
    return max(levels, key=_SCOPE_RANK.__getitem__) if levels else "built"


def check_wording(
    bullet: Bullet, text: str, lexicon: Lexicon, *, extra_tech: Collection[str] = ()
) -> tuple[Violation, ...]:
    """Every way ``text`` (profile markup) asserts more than ``bullet``'s claims allow.

    ``extra_tech`` are canonical terms the user confirmed for this bullet on one
    resume only; they, and the terms they are made of, may be named on top of its claims.
    """
    plain = markup_to_plain(text)
    metrics = {c.value for c in bullet.claims if isinstance(c, MetricClaim)}
    tech = {v for c in bullet.claims if isinstance(c, TechClaim) for v in c.values}
    for term in extra_tech:
        tech |= {term, *lexicon.parts(term)}

    violations = [
        Violation("metric", value, f"states {value!r}, which is not a recorded number for this bullet")
        for value in dict.fromkeys(extract_metrics(plain))
        if value not in metrics
    ]
    violations += [
        Violation("tech", term, f"mentions {term}, which this bullet does not claim")
        for term in lexicon.find(plain)
        if term not in tech
    ]
    claimed, stated = claimed_scope(bullet), infer_scope(plain)
    if _SCOPE_RANK[stated] > _SCOPE_RANK[claimed]:
        violations.append(
            Violation("scope", stated, f"implies the work was {stated}, but it is recorded as {claimed}")
        )
    return tuple(violations)
