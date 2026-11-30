"""Minimal, strict helpers for reading LaTeX source."""

from __future__ import annotations

import re

__all__ = ["TexParseError", "read_group", "read_groups", "strip_comments", "find_commands"]


class TexParseError(ValueError):
    """Raised when LaTeX source does not have the expected structure."""


def read_group(text: str, pos: int) -> tuple[str, int]:
    """Read a ``{...}`` group, skipping leading whitespace.

    Returns the group's content and the index just past its closing brace.
    Escaped braces (``\\{`` and ``\\}``) do not count toward nesting.
    """
    i = pos
    while i < len(text) and text[i].isspace():
        i += 1
    if i >= len(text) or text[i] != "{":
        snippet = text[i : i + 20]
        raise TexParseError(f"expected '{{' but found {snippet!r}")
    depth = 0
    start = i
    while i < len(text):
        ch = text[i]
        if ch == "\\":
            i += 2
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[start + 1 : i], i + 1
        i += 1
    raise TexParseError(f"unterminated group starting with {text[start:start + 30]!r}")


def read_groups(text: str, pos: int, count: int) -> tuple[tuple[str, ...], int]:
    groups: list[str] = []
    for _ in range(count):
        content, pos = read_group(text, pos)
        groups.append(content)
    return tuple(groups), pos


_COMMENT_RE = re.compile(r"(?<!\\)%[^\n]*")


def strip_comments(text: str) -> str:
    """Remove ``%`` comments (to end of line), keeping escaped ``\\%``."""
    return _COMMENT_RE.sub("", text)


def find_commands(text: str, name: str) -> list[int]:
    """Positions just past each ``\\name`` (not followed by another letter)."""
    pattern = re.compile(r"\\" + re.escape(name) + r"(?![A-Za-z])")
    return [m.end() for m in pattern.finditer(text)]
