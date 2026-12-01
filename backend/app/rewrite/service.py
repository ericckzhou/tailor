"""Turn raw model output into suggestions the user can safely review."""

from __future__ import annotations

from dataclasses import dataclass

from app.lexicon import Lexicon
from app.models.resume import Bullet
from app.profile.variants import WordingError, normalize_wording
from app.rewrite.prompt import build_request
from app.rewrite.provider import Rewriter
from app.tailor.factcheck import Violation, check_wording
from app.tailor.posting import Posting

__all__ = ["MAX_SUGGESTIONS", "Suggestion", "suggest_rewrites"]

MAX_SUGGESTIONS = 5


@dataclass(frozen=True)
class Suggestion:
    text: str
    ok: bool  # passes fact-check and can be added as-is
    violations: tuple[Violation, ...] = ()
    error: str | None = None


def _review(bullet: Bullet, raw: str, lexicon: Lexicon) -> Suggestion:
    try:
        text = normalize_wording(raw)
    except WordingError as exc:
        return Suggestion(text=" ".join(raw.split()), ok=False, error=str(exc))
    violations = check_wording(bullet, text, lexicon)
    return Suggestion(text=text, ok=not violations, violations=violations)


def suggest_rewrites(
    bullet: Bullet,
    posting: Posting | None,
    rewriter: Rewriter,
    lexicon: Lexicon,
    *,
    count: int = 3,
    variant_id: str | None = None,
    instruction: str = "",
) -> tuple[Suggestion, ...]:
    """Ask ``rewriter`` for ``count`` rewordings of the wording ``variant_id``; fact-checked ones first.

    Wordings the bullet already has, blanks and repeats are dropped. Raises
    ``UnknownVariant`` when the bullet has no such wording.
    """
    if not 1 <= count <= MAX_SUGGESTIONS:
        raise ValueError(f"count must be between 1 and {MAX_SUGGESTIONS}")
    focus = tuple(t.term for t in posting.terms) if posting else ()
    request = build_request(bullet, focus, count, variant_id=variant_id, instruction=instruction)
    existing = {v.text for v in bullet.variants}
    seen: set[str] = set()
    suggestions: list[Suggestion] = []
    for raw in rewriter.propose(request):
        if not raw.strip():
            continue
        suggestion = _review(bullet, raw, lexicon)
        if suggestion.text in existing or suggestion.text in seen:
            continue
        seen.add(suggestion.text)
        suggestions.append(suggestion)
    return tuple(sorted(suggestions, key=lambda s: not s.ok))
