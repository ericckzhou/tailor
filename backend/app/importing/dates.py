"""Read date ranges written in unambiguous formats.

"Sep 2018 – May 2022", "September 2018 - Present" and "09/2018 – 05/2022" are
read to the month. Anything else ("2018 – 2022", "Summer 2023", "Expected May
2026", a single date) returns None and the dates are kept only as written.
"""

from __future__ import annotations

import re

from pydantic import ValidationError

from app.models.resume import DateRange

__all__ = ["read_date_range"]

_MONTHS = {
    name: number
    for number, names in enumerate(
        (
            ("jan", "january"), ("feb", "february"), ("mar", "march"), ("apr", "april"),
            ("may",), ("jun", "june"), ("jul", "july"), ("aug", "august"),
            ("sep", "sept", "september"), ("oct", "october"), ("nov", "november"), ("dec", "december"),
        ),
        start=1,
    )
    for name in names
}  # fmt: skip
_PRESENT = frozenset({"present", "current", "now", "today", "ongoing"})
_NAMED = r"([A-Za-z]+)\.?,?\s+(\d{4})"
_NUMERIC = r"(\d{1,2})/(\d{4})"
_SEPARATOR = re.compile(r"\s*(?:–|—|-{1,3})\s*|\s+to\s+", re.IGNORECASE)


def _month(text: str) -> str | None:
    text = text.strip()
    named = re.fullmatch(_NAMED, text)
    if named:
        number = _MONTHS.get(named.group(1).lower())
        return f"{named.group(2)}-{number:02d}" if number else None
    numeric = re.fullmatch(_NUMERIC, text)
    if numeric and 1 <= int(numeric.group(1)) <= 12:
        return f"{numeric.group(2)}-{int(numeric.group(1)):02d}"
    return None


def read_date_range(text: str) -> DateRange | None:
    parts = _SEPARATOR.split(text.strip())
    if len(parts) != 2:
        return None
    start = _month(parts[0])
    end = "present" if parts[1].strip().lower() in _PRESENT else _month(parts[1])
    if start is None or end is None:
        return None
    try:
        return DateRange(start=start, end=end)
    except ValidationError:
        return None
