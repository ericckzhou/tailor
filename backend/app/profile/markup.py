"""Inline text markup used in the YAML profile.

The profile stores text as plain Unicode with one formatting construct,
``**bold**``. Conversion to and from LaTeX is strict: anything the converter
does not understand raises ``MarkupError`` instead of being dropped, so an
import can never silently lose content.
"""

from __future__ import annotations

import re

__all__ = ["MarkupError", "tex_to_markup", "markup_to_tex", "markup_to_plain"]


class MarkupError(ValueError):
    """Raised when text contains markup that cannot be converted losslessly."""


_TEX_ESCAPES = {"%": "%", "&": "&", "#": "#", "$": "$", "_": "_", "{": "{", "}": "}"}
_TEXT_COMMANDS = {
    "textbackslash": "\\",
    "textasciitilde": "~",
    "textasciicircum": "^",
}
_COMMAND_RE = re.compile(r"\\([A-Za-z]+)")


def _read_braced(text: str, start: int) -> tuple[str, int]:
    """Return the content of a brace group starting at ``text[start] == '{'``."""
    if start >= len(text) or text[start] != "{":
        raise MarkupError(f"expected '{{' at position {start}")
    depth = 0
    i = start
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
    raise MarkupError("unterminated brace group")


def _plain_tex_to_markup(tex: str, *, allow_bold: bool) -> str:
    out: list[str] = []
    i = 0
    while i < len(tex):
        ch = tex[i]
        if ch == "\\":
            nxt = tex[i + 1] if i + 1 < len(tex) else ""
            if nxt in _TEX_ESCAPES:
                out.append(_TEX_ESCAPES[nxt])
                i += 2
                continue
            match = _COMMAND_RE.match(tex, i)
            if not match:
                raise MarkupError(f"unsupported LaTeX sequence near: {tex[i:i + 12]!r}")
            name = match.group(1)
            end = match.end()
            if name == "textbf":
                if not allow_bold:
                    raise MarkupError("nested \\textbf is not supported")
                inner, end = _read_braced(tex, end)
                out.append("**" + _plain_tex_to_markup(inner, allow_bold=False) + "**")
                i = end
                continue
            if name in _TEXT_COMMANDS:
                if tex.startswith("{}", end):
                    end += 2
                out.append(_TEXT_COMMANDS[name])
                i = end
                continue
            raise MarkupError(f"unsupported LaTeX command \\{name}")
        if ch in "{}":
            raise MarkupError(f"unexpected brace in text: {tex!r}")
        if tex.startswith("---", i):
            out.append("—")
            i += 3
            continue
        if tex.startswith("--", i):
            out.append("–")
            i += 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def tex_to_markup(tex: str) -> str:
    """Convert inline LaTeX (as used in resume bullets) to profile markup."""
    return _plain_tex_to_markup(tex, allow_bold=True)


_ESCAPE_MAP = {
    "\\": r"\textbackslash{}",
    "~": r"\textasciitilde{}",
    "^": r"\textasciicircum{}",
    "%": r"\%",
    "&": r"\&",
    "#": r"\#",
    "$": r"\$",
    "_": r"\_",
    "{": r"\{",
    "}": r"\}",
    "—": "---",
    "–": "--",
}


def _escape(text: str) -> str:
    return "".join(_ESCAPE_MAP.get(ch, ch) for ch in text)


def markup_to_tex(markup: str) -> str:
    """Convert profile markup to LaTeX, escaping every special character."""
    parts = markup.split("**")
    if len(parts) % 2 == 0:
        raise MarkupError(f"unbalanced '**' in: {markup!r}")
    out: list[str] = []
    for index, part in enumerate(parts):
        escaped = _escape(part)
        out.append(r"\textbf{" + escaped + "}" if index % 2 else escaped)
    return "".join(out)


def markup_to_plain(markup: str) -> str:
    """Plain text for ATS-friendly output and keyword matching."""
    return markup.replace("**", "")
