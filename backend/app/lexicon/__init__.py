"""Technology lexicon: deterministic, longest-first term matching."""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from ruamel.yaml import YAML

__all__ = ["Lexicon", "Term", "default_lexicon"]

_LEXICON_FILE = Path(__file__).with_name("tech.yml")


@dataclass(frozen=True)
class Term:
    term: str
    aliases: tuple[str, ...] = ()
    case_sensitive: bool = False
    tags: tuple[str, ...] = ()


@dataclass(frozen=True)
class _Form:
    text: str
    canonical: str
    pattern: re.Pattern[str]


def _pattern(form: str, case_sensitive: bool) -> re.Pattern[str]:
    flags = 0 if case_sensitive else re.IGNORECASE
    return re.compile(r"(?<![A-Za-z0-9])" + re.escape(form) + r"(?![A-Za-z0-9+#])", flags)


class Lexicon:
    def __init__(self, terms: tuple[Term, ...]) -> None:
        self._terms = {t.term: t for t in terms}
        forms: list[_Form] = []
        lookup: dict[str, str] = {}
        for t in terms:
            for form in (t.term, *t.aliases):
                forms.append(_Form(form, t.term, _pattern(form, t.case_sensitive)))
                lookup.setdefault(form.lower(), t.term)
        # Longest first; ties broken alphabetically so order never depends on file order.
        self._forms = tuple(sorted(forms, key=lambda f: (-len(f.text), f.text)))
        self._lookup = lookup

    @property
    def terms(self) -> tuple[str, ...]:
        return tuple(sorted(self._terms))

    def find(self, text: str) -> tuple[str, ...]:
        """Canonical terms mentioned in ``text``, in order of first appearance."""
        taken: list[tuple[int, int]] = []
        hits: list[tuple[int, str]] = []
        for form in self._forms:
            for match in form.pattern.finditer(text):
                start, end = match.span()
                if any(start < e and s < end for s, e in taken):
                    continue
                taken.append((start, end))
                hits.append((start, form.canonical))
        ordered: list[str] = []
        for _, canonical in sorted(hits):
            if canonical not in ordered:
                ordered.append(canonical)
        return tuple(ordered)

    def canonical(self, term: str) -> str | None:
        return self._lookup.get(term.strip().lower())

    def aliases(self, term: str) -> tuple[str, ...]:
        canonical = self.canonical(term)
        return self._terms[canonical].aliases if canonical else ()

    def parts(self, term: str) -> frozenset[str]:
        """Other canonical terms named inside ``term``'s spellings, e.g. LLM in "LLM Evaluation"."""
        canonical = self.canonical(term)
        if canonical is None:
            return frozenset()
        found: set[str] = set()
        for form in (canonical, *self._terms[canonical].aliases):
            words = form.split()
            for start in range(len(words)):
                for end in range(start + 1, len(words) + 1):
                    if end - start < len(words):
                        found.update(self.find(" ".join(words[start:end])))
        found.discard(canonical)
        return frozenset(found)

    def tags(self, term: str) -> tuple[str, ...]:
        canonical = self.canonical(term)
        return self._terms[canonical].tags if canonical else ()


def load_lexicon(path: Path) -> Lexicon:
    raw = YAML(typ="safe").load(path.read_text(encoding="utf-8"))
    terms = tuple(
        Term(
            term=str(item["term"]),
            aliases=tuple(str(a) for a in item.get("aliases", ())),
            case_sensitive=bool(item.get("case_sensitive", False)),
            tags=tuple(item.get("tags", ())),
        )
        for item in raw
    )
    names = [t.term for t in terms]
    duplicates = {n for n in names if names.count(n) > 1}
    if duplicates:
        raise ValueError(f"duplicate lexicon terms: {sorted(duplicates)}")
    return Lexicon(terms)


@lru_cache(maxsize=1)
def default_lexicon() -> Lexicon:
    return load_lexicon(_LEXICON_FILE)
