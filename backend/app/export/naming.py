"""File and folder names for exported resumes.

Agreed convention: the PDF a recruiter receives is ``Firstname-Lastname-Resume-Company.pdf``
(``Firstname-Lastname-Resume.pdf`` for the profile's own resume), with the PDF title
"Firstname Lastname – Resume". The role never appears in either; it goes only in the
private archive name, ``<date>_<company>_<role>``.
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
# Long enough for most company names; keeps the whole filename comfortably short.
_MAX_COMPANY = 40


def ascii_fold(text: str) -> str:
    """Best-effort ASCII transliteration: "Nguyễn" -> "Nguyen"; unmappable characters are dropped."""
    decomposed = unicodedata.normalize("NFKD", text.translate(_FOLD))
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.encode("ascii", "ignore").decode("ascii")


def _clean_name(name: str) -> str:
    return " ".join(name.split())


def _filename_part(text: str) -> str:
    folded = _APOSTROPHES.sub("", ascii_fold(_clean_name(text)))
    return _HYPHENS.sub("-", _FILENAME_JUNK.sub("-", folded)).strip("-")


def _named(name: str, kind: str, company: str | None) -> str:
    suffix = _filename_part(company or "")[:_MAX_COMPANY].rstrip("-")
    parts = [p for p in (_filename_part(name), kind, suffix) if p]
    return "-".join(parts) + ".pdf"


def pdf_filename(name: str, company: str | None = None) -> str:
    """``Firstname-Lastname-Resume-Company.pdf``; parts with nothing ASCII left are dropped."""
    return _named(name, "Resume", company)


def pdf_title(name: str) -> str:
    return f"{_clean_name(name)} – Resume"


def letter_filename(name: str, company: str | None = None) -> str:
    """``Firstname-Lastname-Cover-Letter-Company.pdf``; parts with nothing ASCII left are dropped."""
    return _named(name, "Cover-Letter", company)


def letter_title(name: str) -> str:
    return f"{_clean_name(name)} – Cover Letter"


def ascii_slug(text: str, *, max_length: int = 40) -> str:
    folded = _APOSTROPHES.sub("", ascii_fold(text).lower())
    slug = _SLUG_JUNK.sub("-", folded).strip("-")
    return slug[:max_length].rstrip("-")


def application_dir_name(on: date, company: str, role: str) -> str:
    return f"{on.isoformat()}_{ascii_slug(company) or 'company'}_{ascii_slug(role) or 'role'}"
