"""File and folder names for exported resumes.

Agreed convention: the PDF a recruiter receives is ``Firstname-Lastname-Resume.pdf``
with the PDF title "Firstname Lastname – Resume". The company and role never
appear in either; they go only in the private archive folder name,
``<date>_<company>_<role>``.
"""

from __future__ import annotations

import re
import unicodedata
from datetime import date

__all__ = ["ascii_fold", "ascii_slug", "letter_filename", "letter_title", "pdf_filename", "pdf_title", "application_dir_name"]

# Letters that NFKD does not decompose into an ASCII base + accent.
_FOLD = str.maketrans(
    {
        "đ": "d", "Đ": "D", "ð": "d", "Ð": "D", "ø": "o", "Ø": "O", "ł": "l", "Ł": "L",
        "ß": "ss", "æ": "ae", "Æ": "AE", "œ": "oe", "Œ": "OE", "þ": "th", "Þ": "Th", "ı": "i",
    }
)  # fmt: skip
_APOSTROPHES = re.compile(r"['’]")
_FILENAME_JUNK = re.compile(r"[^A-Za-z0-9-]+")
_SLUG_JUNK = re.compile(r"[^a-z0-9]+")
_HYPHENS = re.compile(r"-{2,}")


def ascii_fold(text: str) -> str:
    """Best-effort ASCII transliteration: "Nguyễn" -> "Nguyen"; unmappable characters are dropped."""
    decomposed = unicodedata.normalize("NFKD", text.translate(_FOLD))
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.encode("ascii", "ignore").decode("ascii")


def _clean_name(name: str) -> str:
    return " ".join(name.split())


def _named(name: str, kind: str) -> str:
    folded = _APOSTROPHES.sub("", ascii_fold(_clean_name(name)))
    stem = _HYPHENS.sub("-", _FILENAME_JUNK.sub("-", folded)).strip("-")
    return f"{stem}-{kind}.pdf" if stem else f"{kind}.pdf"


def pdf_filename(name: str) -> str:
    """``Firstname-Lastname-Resume.pdf``; just ``Resume.pdf`` if nothing ASCII survives."""
    return _named(name, "Resume")


def pdf_title(name: str) -> str:
    return f"{_clean_name(name)} – Resume"


def letter_filename(name: str) -> str:
    """``Firstname-Lastname-Cover-Letter.pdf``; just ``Cover-Letter.pdf`` if nothing ASCII survives."""
    return _named(name, "Cover-Letter")


def letter_title(name: str) -> str:
    return f"{_clean_name(name)} – Cover Letter"


def ascii_slug(text: str, *, max_length: int = 40) -> str:
    folded = _APOSTROPHES.sub("", ascii_fold(text).lower())
    slug = _SLUG_JUNK.sub("-", folded).strip("-")
    return slug[:max_length].rstrip("-")


def application_dir_name(on: date, company: str, role: str) -> str:
    return f"{on.isoformat()}_{ascii_slug(company) or 'company'}_{ascii_slug(role) or 'role'}"
