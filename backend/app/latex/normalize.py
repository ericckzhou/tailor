"""Controlled normalization for comparing LaTeX sources.

Exactly two things are normalized, both of which cannot change the compiled
output of this template:

1. ``%`` comments are removed (escaped ``\\%`` is kept).
2. Every run of whitespace (spaces, tabs, newlines) becomes a single space.

Note that (2) also merges blank lines, which LaTeX treats as paragraph breaks.
This is why source comparison alone is not proof of identical output; the
PDF text, visual and hyperlink comparisons in ``app.verify`` close that gap.
"""

from __future__ import annotations

import re

from app.latex.parse import strip_comments

__all__ = ["normalize_tex", "first_difference"]

_WS_RE = re.compile(r"\s+")


def normalize_tex(text: str) -> str:
    return _WS_RE.sub(" ", strip_comments(text)).strip()


def first_difference(a: str, b: str, context: int = 60) -> str | None:
    """Describe the first position where two strings differ, or None."""
    if a == b:
        return None
    limit = min(len(a), len(b))
    index = next((i for i in range(limit) if a[i] != b[i]), limit)
    lo = max(0, index - context)
    return (
        f"first difference at character {index}:\n"
        f"  expected: …{a[lo:index + context]}…\n"
        f"  actual:   …{b[lo:index + context]}…"
    )
