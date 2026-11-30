"""A strict, forward-only reader over comment-free LaTeX source.

Every piece of input must be consumed explicitly. Anything left over or out
of place raises ``TexParseError`` with a snippet of where it happened, so
unexpected content is never silently skipped.
"""

from __future__ import annotations

import re

from app.latex.parse import TexParseError, read_group, read_groups

__all__ = ["Cursor"]


def _literal_pattern(literal: str) -> re.Pattern[str]:
    """Match ``literal`` allowing any whitespace where it has whitespace.

    A literal ending in a letter (a control word such as ``\\small``) must not
    be followed by another letter, so ``\\small`` never matches ``\\smaller``.
    """
    pieces = [re.escape(p) for p in literal.split()]
    pattern = r"\s*".join(pieces)
    if literal[-1:].isalpha():
        pattern += r"(?![A-Za-z])"
    return re.compile(pattern)


class Cursor:
    def __init__(self, text: str, where: str) -> None:
        self._text = text
        self._pos = 0
        self._where = where

    def _skip_ws(self) -> None:
        while self._pos < len(self._text) and self._text[self._pos].isspace():
            self._pos += 1

    def snippet(self, length: int = 40) -> str:
        self._skip_ws()
        return self._text[self._pos : self._pos + length]

    def error(self, message: str) -> TexParseError:
        return TexParseError(f"{self._where}: {message} (near {self.snippet()!r})")

    def at(self, literal: str) -> bool:
        self._skip_ws()
        return _literal_pattern(literal).match(self._text, self._pos) is not None

    def accept(self, literal: str) -> bool:
        self._skip_ws()
        match = _literal_pattern(literal).match(self._text, self._pos)
        if match is None:
            return False
        self._pos = match.end()
        return True

    def expect(self, literal: str) -> None:
        if not self.accept(literal):
            raise self.error(f"expected {literal!r}")

    def group(self) -> str:
        try:
            content, self._pos = read_group(self._text, self._pos)
        except TexParseError as exc:
            raise self.error(str(exc)) from exc
        return content

    def groups(self, count: int) -> tuple[str, ...]:
        try:
            content, self._pos = read_groups(self._text, self._pos, count)
        except TexParseError as exc:
            raise self.error(str(exc)) from exc
        return content

    def until(self, literal: str) -> str:
        """Consume and return everything before ``literal`` (which stays unread)."""
        match = _literal_pattern(literal).search(self._text, self._pos)
        if match is None:
            raise self.error(f"expected {literal!r} later on")
        content = self._text[self._pos : match.start()]
        self._pos = match.start()
        return content

    def rest(self) -> str:
        """Consume and return everything that is left."""
        content = self._text[self._pos :]
        self._pos = len(self._text)
        return content

    def at_end(self) -> bool:
        self._skip_ws()
        return self._pos >= len(self._text)

    def expect_end(self) -> None:
        if not self.at_end():
            raise self.error("unexpected content")
