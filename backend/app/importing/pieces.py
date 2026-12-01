"""Split LaTeX source into pieces and read the text each one shows.

A piece is a run of physical lines grouped while braces are still open, so a
multi-line ``\\newcommand`` or bullet is one piece. Offsets always refer to
the original source: comments are blanked out with spaces, never removed.

Visible text strips command names and keeps their arguments, except for a
short list of layout commands whose arguments are dropped too. It is used to
tell content from formatting; it is never stored in the profile.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import Literal

__all__ = ["Piece", "blank_comments", "split_pieces", "visible_text"]

PieceKind = Literal["content", "formatting"]

_COMMENT_RE = re.compile(r"(?<!\\)%[^\n]*")
_COMMAND_RE = re.compile(r"\\([A-Za-z@]+)\*?")
_WS_RE = re.compile(r"\s+")
_BEGIN_DOCUMENT = r"\begin{document}"

# Every argument of these is layout, not content.
_DROP_ARGS = frozenset(
    {
        "vspace", "hspace", "vskip", "hskip", "setlength", "addtolength", "rule", "extracolsep",
        "fontsize", "includegraphics", "color", "pagecolor", "linespread", "titlespacing",
        "titleformat", "definecolor", "colorlet", "geometry", "hypersetup", "usepackage",
        "documentclass", "RequirePackage", "newcommand", "renewcommand", "providecommand",
        "newenvironment", "renewenvironment", "setcounter", "addtocounter", "raisebox",
        "label", "ref", "pagestyle", "thispagestyle", "urlstyle", "input", "fontspec",
        "setmainfont", "setsansfont", "newfontfamily", "faicon", "icon",
    }
)  # fmt: skip
# Only the first argument is layout (\textcolor{red}{shown}).
_DROP_FIRST = frozenset({"textcolor", "colorbox", "fcolorbox", "scalebox"})
# Environments whose arguments after the name are all layout.
_TABLE_ENVS = frozenset({"tabular", "tabular*", "tabularx", "minipage", "multicols", "array", "longtable"})
_SYMBOLS = {
    "textbar": "|", "textbullet": "•", "textbackslash": "\\", "textasciitilde": "~",
    "textasciicircum": "^", "ldots": "…", "dots": "…", "textendash": "–", "textemdash": "—",
    "LaTeX": "LaTeX", "TeX": "TeX", "textperiodcentered": "·", "cdot": "·", "bullet": "•",
}  # fmt: skip
_ESCAPED = frozenset("&%_#${}")

# Preamble lines starting with these are document setup, not content.
_SETUP_NAMES = frozenset(
    {
        "documentclass", "usepackage", "RequirePackage", "PassOptionsToPackage", "input", "include",
        "def", "gdef", "edef", "let", "pagestyle", "thispagestyle", "urlstyle", "hypersetup",
        "geometry", "definecolor", "colorlet", "linespread", "raggedbottom", "raggedright",
        "makeatletter", "makeatother", "titleformat", "titlespacing", "fancyhf", "fancyhead",
        "fancyfoot", "pagenumbering", "frenchspacing", "sloppy", "pdfgentounicode", "addtolength",
        "moderncvstyle", "moderncvcolor", "moderncvtheme", "fontdir", "nofiles", "selectfont",
        "fontsize", "special", "AtBeginDocument", "AtEndDocument", "pretolerance", "tolerance",
        "hyphenation", "nopagebreak", "flushbottom", "color", "normalsize",
    }
)  # fmt: skip
_SETUP_PREFIXES = ("set", "new", "renew", "provide", "Declare", "pdf")


@dataclass(frozen=True)
class Piece:
    id: str
    start: int
    end: int
    kind: PieceKind
    visible: str


def blank_comments(tex: str) -> str:
    """The source with every ``%`` comment replaced by spaces, so offsets are kept."""
    return _COMMENT_RE.sub(lambda m: " " * len(m.group(0)), tex)


def _depth(line: str, depth: int) -> int:
    i = 0
    while i < len(line):
        ch = line[i]
        if ch == "\\":
            i += 2
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        i += 1
    return depth


def _trimmed(text: str, start: int, end: int) -> tuple[int, int]:
    while start < end and text[start].isspace():
        start += 1
    while end > start and text[end - 1].isspace():
        end -= 1
    return start, end


def _is_setup(raw: str) -> bool:
    match = _COMMAND_RE.match(raw)
    if not match:
        return False
    name = match.group(1)
    return name in _SETUP_NAMES or name.startswith(_SETUP_PREFIXES)


def split_pieces(tex: str) -> tuple[Piece, ...]:
    """Every non-blank piece of ``tex`` in order, each classed as content or formatting.

    When unsure a piece counts as content, so it has to be mapped or excluded.
    """
    masked = blank_comments(tex)
    body_start = masked.find(_BEGIN_DOCUMENT)
    spans: list[tuple[int, int]] = []
    start: int | None = None
    depth = 0
    pos = 0
    for line in masked.splitlines(keepends=True):
        if start is None:
            start = pos
        pos += len(line)
        depth = _depth(line, depth)
        if depth > 0:
            continue
        spans.append((start, pos))
        start, depth = None, 0
    if start is not None:
        spans.append((start, len(masked)))

    pieces: list[Piece] = []
    for raw_start, raw_end in spans:
        s, e = _trimmed(masked, raw_start, raw_end)
        if s == e:
            continue
        raw = masked[s:e]
        visible = visible_text(raw)
        in_preamble = body_start >= 0 and s < body_start
        formatting = not visible or (in_preamble and _is_setup(raw))
        pieces.append(Piece(f"p{len(pieces) + 1}", s, e, "formatting" if formatting else "content", visible))
    return tuple(pieces)


def _skip_group(text: str, i: int, open_: str, close: str) -> int:
    """Index just past the group opening at ``text[i]``; the end of text if it never closes."""
    depth = 0
    while i < len(text):
        ch = text[i]
        if ch == "\\":
            i += 2
            continue
        if ch == open_:
            depth += 1
        elif ch == close:
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    return len(text)


def _skip_ws(text: str, i: int) -> int:
    while i < len(text) and text[i] in " \t":
        i += 1
    return i


def _skip_args(text: str, i: int, *, limit: int | None = None, optional_only: bool = False) -> int:
    """Skip the ``[...]`` and ``{...}`` arguments starting at ``i``."""
    taken = 0
    while limit is None or taken < limit:
        j = _skip_ws(text, i)
        if j < len(text) and text[j] == "[":
            i = _skip_group(text, j, "[", "]")
        elif j < len(text) and text[j] == "{" and not optional_only:
            i = _skip_group(text, j, "{", "}")
            taken += 1
        else:
            break
    return i


def _read_env(text: str, i: int) -> tuple[str, int]:
    j = _skip_ws(text, i)
    if j >= len(text) or text[j] != "{":
        return "", i
    end = _skip_group(text, j, "{", "}")
    return text[j + 1 : end - 1], end


def _command(text: str, i: int, out: list[str]) -> int:
    """Handle the backslash at ``text[i]``; returns where reading continues."""
    nxt = text[i + 1] if i + 1 < len(text) else ""
    if nxt == "\\":
        out.append(" ")
        return _skip_args(text, i + 2, optional_only=True)  # \\[4pt]
    if nxt in _ESCAPED:
        out.append(nxt)
        return i + 2
    match = _COMMAND_RE.match(text, i)
    if not match:
        out.append(" ")  # control symbols such as \, or \;
        return i + 2
    name, end = match.group(1), match.end()
    if name in _SYMBOLS:
        out.append(_SYMBOLS[name])
        return end
    if name in _DROP_ARGS:
        return _skip_args(text, end)
    if name in _DROP_FIRST:
        return _skip_args(text, end, limit=1)
    if name in ("begin", "end"):
        env, end = _read_env(text, end)
        return _skip_args(text, end, optional_only=env not in _TABLE_ENVS)
    return end


def visible_text(tex: str) -> str:
    """The text ``tex`` shows: command names and layout dropped, escapes undone, whitespace collapsed."""
    tex = tex.replace("$|$", " ")
    out: list[str] = []
    i = 0
    while i < len(tex):
        ch = tex[i]
        if ch == "\\":
            i = _command(tex, i, out)
            continue
        if ch in "{}&~$":
            out.append(" " if ch != "$" else "")
        elif tex.startswith("---", i):
            out.append("—")
            i += 3
            continue
        elif tex.startswith("--", i):
            out.append("–")
            i += 2
            continue
        else:
            out.append(ch)
        i += 1
    text = unicodedata.normalize("NFKC", "".join(out))
    return _WS_RE.sub(" ", text).strip()
