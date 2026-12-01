"""Every check an AI-extracted draft must pass before it can become the profile.

Ready means every part of the source is mapped, formatting, or excluded by
the user, every flag that can be accepted was accepted, and no flag that
blocks remains. This shows provenance, not proof that nothing was lost.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, replace

from app.importing.attribution import attribute
from app.importing.build import build_resume
from app.importing.draft import Draft
from app.importing.pieces import Piece, blank_comments, split_pieces
from app.importing.report import Flag, Segment
from app.lexicon import Lexicon, default_lexicon
from app.models.resume import Resume

__all__ = ["CheckResult", "check_draft"]


@dataclass(frozen=True)
class CheckResult:
    pieces: tuple[Piece, ...]
    segments: tuple[Segment, ...]
    flags: tuple[Flag, ...]
    errors: tuple[str, ...]
    resume: Resume | None

    @property
    def ready(self) -> bool:
        return not self.errors and self.resume is not None

    def to_json(self) -> dict:
        return {
            "pieces": [asdict(p) for p in self.pieces],
            "segments": [asdict(s) for s in self.segments],
            "flags": [{**asdict(f), "acceptable": f.acceptable} for f in self.flags],
            "ready": self.ready,
            "errors": list(self.errors),
        }


def _errors(
    segments: tuple[Segment, ...], flags: tuple[Flag, ...], excluded: frozenset[str], accepted: frozenset[str]
) -> list[str]:
    errors: list[str] = []
    for flag in flags:
        if not flag.acceptable:
            errors.append(f"{flag.path}: {flag.message}")
        elif not flag.accepted:
            errors.append(f"{flag.path}: {flag.message} (accept it to continue)")
    errors.extend(f"source text not mapped or excluded: {s.text!r}" for s in segments if s.status == "leftover")
    leftover_ids = {s.id for s in segments if s.id is not None}
    errors.extend(f"excluded text no longer applies: {i}" for i in sorted(excluded - leftover_ids))
    flag_ids = {f.id for f in flags if f.acceptable}
    errors.extend(f"accepted flag no longer applies: {i}" for i in sorted(accepted - flag_ids))
    return errors


def check_draft(
    tex: str,
    draft: Draft,
    *,
    approved_at: str,
    excluded: frozenset[str] = frozenset(),
    accepted: frozenset[str] = frozenset(),
    lexicon: Lexicon | None = None,
) -> CheckResult:
    pieces = split_pieces(tex)
    segments, located = attribute(blank_comments(tex), pieces, draft, excluded)
    resume, built = build_resume(draft, approved_at=approved_at, lexicon=lexicon or default_lexicon())
    flags = tuple(replace(f, accepted=f.id in accepted) for f in (*located, *built))
    errors = _errors(segments, flags, excluded, accepted)
    return CheckResult(pieces, segments, flags, tuple(errors), resume)
