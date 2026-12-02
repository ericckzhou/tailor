"""Turn a job posting's HTML into the plain text a user would have pasted.

Headings and paragraphs become their own lines, list items become ``- item``
lines, and scripts, styles and page chrome (navigation, footers, forms,
buttons) are dropped. A page's schema.org ``JobPosting`` (JSON-LD), when it
has one, is found too, since it usually holds the full posting.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from html import unescape
from html.parser import HTMLParser
from typing import Any

__all__ = ["Page", "html_to_text", "read_page", "unescaped_html_to_text"]

# Never shown as posting text. None of these are void elements, so each start tag has an end tag.
_SKIP = frozenset({"script", "style", "noscript", "template", "svg", "head", "nav", "footer", "form", "button", "select", "iframe"})
_BLOCK = frozenset(
    {"p", "div", "section", "article", "main", "header", "aside", "h1", "h2", "h3", "h4", "h5", "h6",
     "ul", "ol", "li", "br", "tr", "table", "dl", "dt", "dd", "blockquote", "pre", "hr"}
)  # fmt: skip
_BLANK_RUN = re.compile(r"\n{3,}")


@dataclass(frozen=True)
class Page:
    title: str | None  # the page's <title>
    text: str  # the visible text
    job_posting: dict[str, Any] | None  # the first schema.org JobPosting in its JSON-LD


class _Reader(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.title: list[str] = []
        self.json_ld: list[str] = []
        self._skipping = 0
        self._in_title = False
        self._ld: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "script" and (dict(attrs).get("type") or "").strip().lower() == "application/ld+json":
            self._ld = []
        if tag == "title":
            self._in_title = True
        if tag in _SKIP:
            self._skipping += 1
        elif not self._skipping:
            self.parts.append("\n- " if tag == "li" else "\n" if tag in _BLOCK else "")

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in _BLOCK and not self._skipping:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag == "script" and self._ld is not None:
            self.json_ld.append("".join(self._ld))
            self._ld = None
        if tag == "title":
            self._in_title = False
        if tag in _SKIP:
            self._skipping = max(0, self._skipping - 1)
        elif not self._skipping and tag in _BLOCK:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self._ld is not None:
            self._ld.append(data)
        elif self._in_title:
            self.title.append(data)
        elif not self._skipping:
            self.parts.append(data)


def _tidy(raw: str) -> str:
    lines = (" ".join(line.split()) for line in raw.splitlines())
    kept = "\n".join(line for line in lines if line != "-")
    return _BLANK_RUN.sub("\n\n", kept).strip()


def html_to_text(html: str) -> str:
    reader = _Reader()
    reader.feed(html)
    reader.close()
    return _tidy("".join(reader.parts))


def _is_posting(node: Any) -> bool:
    kind = node.get("@type") if isinstance(node, dict) else None
    return kind == "JobPosting" or (isinstance(kind, list) and "JobPosting" in kind)


def _find_posting(node: Any) -> dict[str, Any] | None:
    if _is_posting(node):
        return node
    children = node if isinstance(node, list) else node.get("@graph", []) if isinstance(node, dict) else []
    for child in children if isinstance(children, list) else []:
        if found := _find_posting(child):
            return found
    return None


def read_page(html: str) -> Page:
    reader = _Reader()
    reader.feed(html)
    reader.close()
    posting = None
    for block in reader.json_ld:
        try:
            posting = _find_posting(json.loads(block))
        except (ValueError, RecursionError):
            continue
        if posting:
            break
    title = " ".join("".join(reader.title).split()) or None
    return Page(title=title, text=_tidy("".join(reader.parts)), job_posting=posting)


def unescaped_html_to_text(escaped: str) -> str:
    """Text of HTML that was itself entity-escaped (Greenhouse, many JSON-LD descriptions)."""
    return html_to_text(unescape(escaped)) if "&lt;" in escaped else html_to_text(escaped)
