"""Check a bullet wording against the facts the bullet is allowed to claim.

A wording may say less than its claims (dropping a number or a technology is
fine) but never more: no number, technology or level of ownership that is not
already recorded as a claim of that bullet.
"""

from __future__ import annotations

import re
from collections.abc import Collection
from dataclasses import dataclass
from typing import Literal

from app.latex.claims import extract_metrics, number_words, stated_scope
from app.lexicon import Lexicon
from app.models.resume import Bullet, MetricClaim, ScopeClaim, ScopeLevel, TechClaim
from app.profile.markup import markup_to_plain

__all__ = ["SCOPE_RANK", "Violation", "backed_numbers", "check_claims", "check_wording", "claimed_scope"]

SCOPE_RANK: dict[ScopeLevel, int] = {"contributed": 0, "built": 1, "owned": 2, "led": 3}


@dataclass(frozen=True)
class Violation:
    kind: Literal["metric", "tech", "scope", "personal"]
    value: str
    message: str


def backed_numbers(recorded: Collection[str]) -> frozenset[str]:
    """The numbers ``recorded`` lets a wording state: each as written, and without its plus sign.

    "10+" already says "at least 10" and "+18%" is an 18% gain, so a plain "10" or "18%"
    claims no more; the reverse would add a claim, so it is not allowed.
    """
    return frozenset(v for value in recorded for v in (value, value.strip("+")) if v)


def claimed_scope(bullet: Bullet) -> ScopeLevel:
    levels = [c.level for c in bullet.claims if isinstance(c, ScopeClaim)]
    return max(levels, key=SCOPE_RANK.__getitem__) if levels else "built"


def check_wording(
    bullet: Bullet, text: str, lexicon: Lexicon, *, extra_tech: Collection[str] = ()
) -> tuple[Violation, ...]:
    """Every way ``text`` (profile markup) asserts more than ``bullet``'s claims allow.

    ``extra_tech`` are canonical terms the user confirmed for this bullet on one
    resume only; they, and the terms they are made of, may be named on top of its claims.
    """
    plain = markup_to_plain(text)
    original = markup_to_plain(bullet.variants[0].text)
    metrics = {c.value for c in bullet.claims if isinstance(c, MetricClaim)}
    tech = {v for c in bullet.claims if isinstance(c, TechClaim) for v in c.values}
    for term in extra_tech:
        tech |= {term, *lexicon.parts(term)}
    violations = check_claims(
        plain, lexicon, metrics=metrics, tech=tech, scope=claimed_scope(bullet),
        stated=stated_scope(plain, backed=original),
    )
    known = " ".join([*(v.text for v in bullet.variants), *tech, *extra_tech])
    return violations + _new_number_words(plain, original, metrics) + _new_names(plain, known, lexicon)


def _new_number_words(plain: str, original: str, metrics: Collection[str]) -> tuple[Violation, ...]:
    """Numbers in words the bullet doesn't state; its own wording backs them, as profiles imported
    before number words counted never recorded them as claims."""
    backed = {*number_words(original), *number_words(" ".join(metrics))}
    return tuple(
        Violation("metric", word, f"states {word!r}, which is not a recorded number for this bullet")
        for word in dict.fromkeys(number_words(plain))
        if word not in backed
    )


_TOKEN = re.compile(r"[A-Za-z][\w.+#]*")  # "Kafka-based" and "CI/CD" are checked part by part
_SENTENCE_END = re.compile(r"[.!?:;]\s*$")


def _word(token: str) -> str:
    return token.rstrip(".")  # "Pal." ends a sentence; "Fly.io" keeps its dot


def _new_names(plain: str, known: str, lexicon: Lexicon) -> tuple[Violation, ...]:
    """Capitalised names (past a sentence's first word) that no wording of the bullet uses.

    The lexicon only knows so many technologies; this catches one it doesn't ("with Elixir")."""
    allowed = {_word(w).lower() for w in _TOKEN.findall(known)}
    for term in lexicon.find(plain):
        allowed |= {_word(w).lower() for form in (term, *lexicon.aliases(term)) for w in _TOKEN.findall(form)}
    names: dict[str, None] = {}
    for match in _TOKEN.finditer(plain):
        word = _word(match.group(0))
        start = plain[: match.start()]
        if not word[0].isupper() or not start.strip() or _SENTENCE_END.search(start):
            continue
        if word.lower() not in allowed and lexicon.canonical(word) is None:
            names[word] = None
    return tuple(Violation("tech", name, f"names {name}, which no wording of this bullet mentions") for name in names)


def check_claims(
    plain: str,
    lexicon: Lexicon,
    *,
    metrics: Collection[str],
    tech: Collection[str],
    scope: ScopeLevel,
    stated: ScopeLevel,
    subject: str = "this bullet",
) -> tuple[Violation, ...]:
    """Every number, technology and level of ownership in ``plain`` beyond what is allowed.

    ``stated`` is the ownership ``plain`` implies, ``scope`` the most it may imply; ``subject``
    names what backs ``plain`` in the messages.
    """
    backed = backed_numbers(metrics)
    violations = [
        Violation("metric", value, f"states {value!r}, which is not a recorded number for {subject}")
        for value in dict.fromkeys(extract_metrics(plain))
        if value not in backed
    ]
    violations += [
        Violation("tech", term, f"mentions {term}, which {subject} does not claim")
        for term in lexicon.find(plain)
        if term not in tech
    ]
    if SCOPE_RANK[stated] > SCOPE_RANK[scope]:
        violations.append(
            Violation("scope", stated, f"implies the work was {stated}, but it is recorded as {scope}")
        )
    return tuple(violations)
