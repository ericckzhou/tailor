"""Guess which company and role a pasted job posting is for.

Best-effort and deterministic: it recognises the usual shapes of copied
postings (labelled fields, LinkedIn/Indeed/Greenhouse/Lever headers, and
phrases like "Acme is hiring a Data Analyst") and returns None for anything
it is unsure of. The guesses only prefill fields the user can edit.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

__all__ = ["JobMeta", "guess_job"]

TOP_LINES = 12
MAX_FIELD = 120
MAX_COMPANY = 60
MAX_ROLE = 80
MAX_ROLE_WORDS = 8
MAX_COMPANY_WORDS = 6


@dataclass(frozen=True)
class JobMeta:
    company: str | None
    role: str | None


_ROLE_WORD = re.compile(
    r"\b(?:engineer|engineering|developer|programmer|intern|internship|co-?op|analyst|scientist|architect"
    r"|designer|manager|lead|specialist|consultant|administrator|technician|researcher|sre|devops|qa"
    r"|tester|director|swe|sde)\b",
    re.IGNORECASE,
)
# Section headings, pronouns and job-board chrome that are never a company or role.
_NOT_A_NAME = re.compile(
    r"^(?:about\b|requirements?|responsibilities|qualifications|what\s+you|who\s+you|benefits|perks"
    r"|nice\s+to\s+have|preferred|bonus|location|remote|hybrid|on-?site|full[\s-]time|part[\s-]time"
    r"|contract|permanent|apply|easy\s+apply|save|salary|compensation|overview|summary|description"
    r"|job\s+description|the\s+(?:role|team|job|position)|our|we|we're|you|your|us)\b",
    re.IGNORECASE,
)
_BOARD_NOISE = re.compile(r"\b(?:ago|applicants?|posted|reposted|promoted)\b", re.IGNORECASE)
_PROSE_WORDS = re.compile(r"\b(?:you|we|our|your|will)\b", re.IGNORECASE)
_DISCIPLINES = {
    "backend", "back-end", "frontend", "front-end", "full", "stack", "fullstack", "platform", "infrastructure",
    "data", "mobile", "ios", "android", "payments", "ml", "ai", "security", "cloud", "web", "new", "grad",
    "junior", "senior", "staff", "principal", "i", "ii", "iii", "iv",
}
_COMPANY_ABBREVIATIONS = {"inc.", "ltd.", "co.", "corp.", "llc.", "l.p.", "s.a."}
_BULLET = re.compile(r"^\s*(?:[-*•·◦▪]|\d+[.)])\s")

_COMPANY_LABEL = re.compile(
    r"^\s*(?:company(?:\s+name)?|employer|organi[sz]ation|hiring\s+company)\s*[:：]\s*(?P<value>.+)$",
    re.IGNORECASE,
)
_ROLE_LABEL = re.compile(
    r"^\s*(?:job\s+title|position(?:\s+title)?|role|title)\s*[:：]\s*(?P<value>.+)$", re.IGNORECASE
)
# A label alone on its line, its value on the next (Workday/Qualcomm-style postings).
_COMPANY_KEY = re.compile(r"^(?:company(?:\s+name)?|employer|organi[sz]ation|hiring\s+company)$", re.IGNORECASE)
_ROLE_KEY = re.compile(r"^(?:job\s+title|position(?:\s+title)?|role|title)$", re.IGNORECASE)
_OTHER_KEY = re.compile(
    r"^(?:job\s+(?:area|function|family|category|type|level|id|code)|department|division|team|category"
    r"|(?:work\s+)?location|employment\s+type|seniority(?:\s+level)?|industry|(?:general\s+)?summary"
    r"|requisition(?:\s+id)?|req\s+id)$",
    re.IGNORECASE,
)
_AT = re.compile(r"^(?P<role>.+?)\s+(?:at|@)\s+(?P<company>.+)$")
_LEADING_AT = re.compile(r"^(?:at|@)\s+(?P<company>.+)$", re.IGNORECASE)
_SEPARATOR = re.compile(r"\s+[-–—|]\s+")
_ABOUT = re.compile(r"^about\s+(?P<name>.+)$", re.IGNORECASE)

_NAME = r"[A-Z0-9][\w&.'’-]*(?:\s+[A-Z0-9][\w&.'’-]*){0,4}"
# The posting introducing its own employer. Stronger than a header line, which can
# name a recruiter or parent company that posted on the employer's behalf.
_COMPANY_INTRO = (
    re.compile(rf"(?P<company>{_NAME})\s+is\s+(?:hiring|looking\s+for|seeking)\b"),
    re.compile(rf"\bAt\s+(?P<company>{_NAME}),\s+we\b"),
)
_COMPANY_JOIN = re.compile(rf"\bJoin\s+(?P<company>{_NAME})")
_ROLE_PROSE = re.compile(
    r"\b(?:looking\s+for|seeking|hiring)\s+(?:an?\s+)?(?P<rest>[^.,;:!?\n]{2,120})", re.IGNORECASE
)
_ROLE_PROSE_STOP = {
    "to", "who", "with", "that", "for", "in", "on", "at", "and", "which", "where", "join", "based", "from",
    "is", "are", "will", "has", "having", "able",
}


def _clean(text: str) -> str:
    text = " ".join(text.replace("**", "").split()).strip(" \"'`#*")
    return text.rstrip(":;,!").strip()


def _name_like(text: str) -> str | None:
    name = _clean(text)
    words = name.split()
    if not name or len(name) > MAX_COMPANY or len(words) > MAX_COMPANY_WORDS:
        return None
    if not (name[0].isupper() or name[0].isdigit()):
        return None
    if _ROLE_WORD.search(name) or _NOT_A_NAME.match(name) or _BOARD_NOISE.search(name):
        return None
    if any(ch in name for ch in ",·•|"):
        return None
    if name.endswith(".") and words[-1].lower() not in _COMPANY_ABBREVIATIONS:
        return None  # a sentence, not a name
    if all(w.lower() in _DISCIPLINES for w in words):
        return None
    return name


def _role_like(text: str) -> str | None:
    if _BULLET.match(text):
        return None
    role = _clean(text)
    if not role or len(role) > MAX_ROLE or len(role.split()) > MAX_ROLE_WORDS:
        return None
    if not role[0].isupper() or not _ROLE_WORD.search(role):
        return None
    if _NOT_A_NAME.match(role) or _PROSE_WORDS.search(role) or role.endswith((".", "!", "?")):
        return None
    return role


def _stacked_role(text: str) -> str | None:
    role = _clean(text)
    if not role or len(role) > MAX_ROLE or len(role.split()) > MAX_ROLE_WORDS:
        return None
    if _PROSE_WORDS.search(role) or role.endswith((".", "!", "?")):
        return None
    return role


def _stacked_fields(lines: list[str]) -> set[int]:
    """Indices of stand-alone label lines and the value line under each."""
    fields: set[int] = set()
    for index, line in enumerate(lines[:-1]):
        key = _clean(line)
        if _COMPANY_KEY.match(key) or _ROLE_KEY.match(key) or _OTHER_KEY.match(key):
            fields.update((index, index + 1))
    return fields


def _labelled(lines: list[str]) -> JobMeta:
    company = role = None
    for index, line in enumerate(lines):
        below = lines[index + 1] if index + 1 < len(lines) else ""
        key = _clean(line)
        if company is None and (m := _COMPANY_LABEL.match(line)):
            company = _name_like(m["value"])
        elif company is None and below and _COMPANY_KEY.match(key):
            company = _name_like(below)
        elif role is None and (m := _ROLE_LABEL.match(line)):
            value = _clean(m["value"])
            role = value if 0 < len(value) <= MAX_FIELD else None
        elif role is None and below and _ROLE_KEY.match(key):
            role = _stacked_role(below)
    return JobMeta(company=company, role=role)


def _split_pair(line: str) -> JobMeta | None:
    """A header line holding both: "Role at Company", "Company - Role", "Role | Company"."""
    if (m := _AT.match(line)) and (role := _role_like(m["role"])) and (company := _name_like(m["company"])):
        return JobMeta(company=company, role=role)
    parts = _SEPARATOR.split(line)
    if len(parts) == 2:
        for role_part, company_part in (parts, parts[::-1]):
            if (role := _role_like(role_part)) and (company := _name_like(company_part)):
                return JobMeta(company=company, role=role)
    return None


def _company_beside(top: list[str], index: int) -> str | None:
    """The company line LinkedIn puts above the title, or Indeed/Greenhouse below it."""
    if index > 0 and (company := _name_like(top[index - 1])):
        return company
    if index + 1 < len(top):
        below = top[index + 1]
        if m := _LEADING_AT.match(below):
            return _name_like(m["company"])
        return _name_like(below)
    return None


def _from_header(top: list[str]) -> JobMeta:
    for index, line in enumerate(top):
        if pair := _split_pair(line):
            return pair
        if role := _role_like(line):
            return JobMeta(company=_company_beside(top, index), role=role)
    return JobMeta(company=None, role=None)


def _first_company(patterns: tuple[re.Pattern[str], ...], text: str) -> str | None:
    for pattern in patterns:
        for m in pattern.finditer(text):
            if company := _name_like(m["company"]):
                return company
    return None


def _company_from_about(lines: list[str]) -> str | None:
    for line in lines:
        if (m := _ABOUT.match(_clean(line))) and (company := _name_like(m["name"])):
            return company
    return None


def _role_from_prose(text: str) -> str | None:
    for m in _ROLE_PROSE.finditer(text):
        words: list[str] = []
        for word in m["rest"].split():
            if word.lower() in _ROLE_PROSE_STOP:
                break
            words.append(word)
        role = " ".join(words)
        if words and len(words) <= MAX_ROLE_WORDS and _ROLE_WORD.search(role):
            return role
    return None


def guess_job(text: str) -> JobMeta:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    fields = _stacked_fields(lines)
    # Blank out labelled fields so "Job Area" and its value never pass as a header.
    top = ["" if index in fields else line for index, line in enumerate(lines[:TOP_LINES])]
    labelled = _labelled(lines)
    header = _from_header(top)
    company = (
        labelled.company
        or _first_company(_COMPANY_INTRO, text)
        or header.company
        or _company_from_about(lines)
        or _first_company((_COMPANY_JOIN,), text)
    )
    role = labelled.role or header.role or _role_from_prose(text)
    return JobMeta(company=company, role=role)
