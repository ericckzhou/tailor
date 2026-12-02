"""Spot an application the user already made for the same job.

Two applications are for the same job when they share a posting link, or when
the company is the same and the role is near enough. Companies are compared
without case, accents, punctuation or legal suffixes ("Acme, Inc." = "acme").
Roles are compared as sets of words, with abbreviations spelled out ("Sr." =
"Senior", "SWE" = "Software Engineer") and seniority levels ignored, so
"Backend Developer II" matches "Backend Developer" but "Frontend Developer"
doesn't; a near miss in spelling still counts. Links are compared without
their scheme, "www.", tracking parameters or a trailing "/apply".
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Literal
from urllib.parse import parse_qsl, urlencode, urlsplit

from app.export.archive import ApplicationRecord

__all__ = ["EarlierApplication", "find_earlier", "normalize_company", "normalize_url", "similar_roles"]

_LEGAL_SUFFIXES = frozenset(
    {"inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company", "gmbh", "plc",
     "sa", "ag", "lp", "llp", "pty", "bv", "nv", "srl"}
)  # fmt: skip
_ABBREVIATIONS = {
    "sr": ("senior",), "jr": ("junior",), "swe": ("software", "engineer"), "eng": ("engineer",),
    "engr": ("engineer",), "dev": ("developer",), "mgr": ("manager",), "fullstack": ("full", "stack"),
    "frontend": ("front", "end"), "backend": ("back", "end"),
}  # fmt: skip
# Words that don't make a role a different job.
_LEVELS = frozenset({"i", "ii", "iii", "iv", "v", "1", "2", "3", "4", "senior", "junior", "mid", "level", "entry"})
_FILLER = frozenset({"a", "an", "and", "the", "of", "for", "to", "with", "remote", "hybrid", "onsite"})
_SPELLING_TOLERANCE = 0.9  # how alike two roles' words must read to count as a typo of each other
# Query parameters that name the job itself; every other one is tracking.
_JOB_PARAMS = frozenset({"gh_jid", "token", "for", "jk", "vjk", "currentjobid", "jobid", "job_id", "id"})
_LINK_SUFFIXES = ("/apply", "/application")

Reason = Literal["url", "company_role"]


@dataclass(frozen=True)
class EarlierApplication:
    record: ApplicationRecord
    reason: Reason  # "url": the same posting link; "company_role": the same company and a similar role


def _words(text: str) -> list[str]:
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", plain.replace("&", " and ")).split()


def normalize_company(name: str) -> str:
    words = _words(name)
    kept = words[1:] if words[:1] == ["the"] else list(words)
    while kept and kept[-1] in _LEGAL_SUFFIXES:
        kept.pop()
    return " ".join(kept or words)


def _role_words(role: str) -> list[str]:
    without_asides = re.sub(r"\([^)]*\)", " ", role)
    expanded = (part for word in _words(without_asides) for part in _ABBREVIATIONS.get(word, (word,)))
    return [w for w in expanded if w not in _LEVELS and w not in _FILLER]


def similar_roles(a: str, b: str) -> bool:
    words_a, words_b = _role_words(a), _role_words(b)
    if not words_a or not words_b:
        return False
    if set(words_a) == set(words_b):
        return True
    ratio = SequenceMatcher(None, " ".join(sorted(words_a)), " ".join(sorted(words_b))).ratio()
    return ratio >= _SPELLING_TOLERANCE


def normalize_url(url: str) -> str | None:
    """The part of a link that names the posting, or None when it isn't an http(s) link."""
    try:
        parts = urlsplit(url.strip())
        host = (parts.hostname or "").lower()
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https") or not host:
        return None
    host = host.removeprefix("www.")
    path = parts.path.rstrip("/")
    for suffix in _LINK_SUFFIXES:
        path = path.removesuffix(suffix)
    query = sorted((k.lower(), v) for k, v in parse_qsl(parts.query) if k.lower() in _JOB_PARAMS)
    return f"{host}{path}" + (f"?{urlencode(query)}" if query else "")


def find_earlier(
    records: Iterable[ApplicationRecord], *, company: str | None, role: str | None, url: str | None
) -> list[EarlierApplication]:
    """Applications for the same job, those with the same link first, each listed once, newest first."""
    records = list(records)
    link = normalize_url(url) if url and url.strip() else None
    company_key = normalize_company(company) if company and company.strip() else ""
    role = role.strip() if role else ""

    by_link = [r for r in records if link and r.job_url and normalize_url(r.job_url) == link]
    seen = {r.id for r in by_link}
    by_job = [
        r for r in records
        if r.id not in seen and company_key and role
        and normalize_company(r.company) == company_key and similar_roles(r.role, role)
    ]  # fmt: skip
    return [EarlierApplication(r, "url") for r in by_link] + [EarlierApplication(r, "company_role") for r in by_job]
