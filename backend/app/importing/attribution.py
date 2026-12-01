"""Span attribution: which characters of the source each draft value came from.

Each quote is located in the raw source of the pieces it cites and claims
that character range. What no value claims is either formatting (layout,
punctuation, or a repeat of text mapped in the same piece, such as a link
target that equals its label) or leftover content the user must decide on.

This shows provenance, not proof that nothing was lost.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass, replace

from app.importing.draft import Draft, Quote, quotes
from app.importing.pieces import Piece, visible_text
from app.importing.report import Flag, Segment, flag_id

__all__ = ["Claim", "attribute"]

_SCHEMES_RE = re.compile(r"\b(?:mailto|tel):", re.IGNORECASE)


@dataclass(frozen=True)
class Claim:
    path: str
    start: int
    end: int


def _occurrences(masked: str, quote: str, start: int, end: int) -> list[tuple[int, int]]:
    """Exact matches of ``quote`` within ``masked[start:end]``, else matches that differ only in whitespace."""
    region = masked[start:end]
    found: list[tuple[int, int]] = []
    at = region.find(quote)
    while at >= 0:
        found.append((start + at, start + at + len(quote)))
        at = region.find(quote, at + 1)
    if found:
        return found
    words = quote.split()
    if not words:
        return []
    pattern = re.compile(r"\s+".join(re.escape(w) for w in words))
    return [(start + m.start(), start + m.end()) for m in pattern.finditer(region)]


def _overlaps(span: tuple[int, int], claims: Iterable[Claim]) -> bool:
    return any(span[0] < c.end and c.start < span[1] for c in claims)


def _where(masked: str, quote: str, pieces: Iterable[Piece]) -> str:
    hits = [p.id for p in pieces if _occurrences(masked, quote, p.start, p.end)]
    return f"; it appears in {', '.join(hits[:5])}" if hits else ""


def _locate(
    masked: str, path: str, quote: Quote, by_id: dict[str, Piece], claims: list[Claim]
) -> tuple[Claim | None, Flag | None]:
    unknown = [ref for ref in quote.src if ref not in by_id]
    cited = [by_id[ref] for ref in quote.src if ref in by_id]
    if unknown or not cited:
        reason = f"cites unknown piece {unknown[0]}" if unknown else "cites no piece"
        message = f"{reason}{_where(masked, quote.tex, by_id.values())}"
        return None, Flag(flag_id("not_found", path, quote.tex), "not_found", path, message)
    regions = [(p.start, p.end) for p in cited]
    if len(cited) > 1:  # a value may run across the pieces it cites
        regions.append((min(p.start for p in cited), max(p.end for p in cited)))
    spans = sorted({span for start, end in regions for span in _occurrences(masked, quote.tex, start, end)})
    if not spans:
        message = f"not found in the source it cites ({', '.join(quote.src)}){_where(masked, quote.tex, by_id.values())}"
        return None, Flag(flag_id("not_found", path, quote.tex), "not_found", path, message)
    free = [span for span in spans if not _overlaps(span, claims)]
    if free:
        return Claim(path, *free[0]), None
    other = next(c.path for c in claims if _overlaps(spans[0], [c]))
    message = f"uses source text already mapped to {other}"
    return Claim(path, *spans[0]), Flag(flag_id("used_twice", path, quote.tex), "used_twice", path, message)


def _plain(text: str) -> str:
    return _SCHEMES_RE.sub(" ", visible_text(text)).strip()


def _segments(masked: str, piece: Piece, claims: list[Claim], excluded: frozenset[str]) -> list[Segment]:
    overlapping = (c for c in claims if c.start < piece.end and piece.start < c.end)
    inside = sorted(
        (Claim(c.path, max(c.start, piece.start), min(c.end, piece.end)) for c in overlapping),
        key=lambda c: (c.start, c.end),
    )
    mapped_text = {_plain(masked[c.start : c.end]) for c in inside}
    out: list[Segment] = []

    def unclaimed(start: int, end: int) -> None:
        if start >= end:
            return
        text = _plain(masked[start:end])
        if piece.kind == "formatting" or not any(ch.isalnum() for ch in text):
            out.append(Segment(start, end, "formatting", piece.id))
        elif text in mapped_text:
            out.append(Segment(start, end, "repeat", piece.id, text=text))
        else:
            ident = f"left:{start}-{end}"
            status = "excluded" if ident in excluded else "leftover"
            out.append(Segment(start, end, status, piece.id, id=ident, text=text))

    cursor = piece.start
    for claim in inside:
        unclaimed(cursor, claim.start)
        if claim.end > cursor:
            out.append(Segment(max(claim.start, cursor), claim.end, "mapped", piece.id, path=claim.path))
            cursor = claim.end
    unclaimed(cursor, piece.end)
    return out


def attribute(
    masked: str, pieces: tuple[Piece, ...], draft: Draft, excluded: frozenset[str]
) -> tuple[tuple[Segment, ...], tuple[Flag, ...]]:
    """Segments covering the whole source in order, and flags on quotes that can't be placed."""
    by_id = {p.id: p for p in pieces}
    claims: list[Claim] = []
    flags: list[Flag] = []
    for path, quote in quotes(draft):
        claim, flag = _locate(masked, path, quote, by_id, claims)
        if claim is not None:
            claims.append(claim)
        if flag is not None:
            flags.append(flag)

    segments: list[Segment] = []
    cursor = 0
    for piece in (*pieces, Piece("", len(masked), len(masked), "formatting", "")):
        if piece.start > cursor:  # blank lines and comments; a value running across pieces still shows as mapped
            gap = _segments(masked, Piece("", cursor, piece.start, "formatting", ""), claims, excluded)
            segments.extend(replace(s, piece=None) for s in gap)
        if piece.id:
            segments.extend(_segments(masked, piece, claims, excluded))
        cursor = piece.end
    return tuple(segments), tuple(flags)
