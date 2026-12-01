"""How much work experience a resume shows, read from its experience dates.

Only the Experience section counts: projects and education are not work
experience. Months are counted inclusively (Sep 2021 - Apr 2022 is 8 months),
an end of "present" counts up to this month, and overlapping jobs count once.
Entries whose dates are not known to the month ("Summer 2023", none at all)
cannot be counted; ``undated`` says how many there are, so the total is never
quietly understated.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date

from app.models.resume import DateRange, Experience

__all__ = ["experience_months", "months_to_years", "undated"]


def _index(year_month: str) -> int:
    year, month = year_month.split("-")
    return int(year) * 12 + int(month) - 1


def _months(dates: DateRange, today: date) -> range:
    end = today.year * 12 + today.month - 1 if dates.end == "present" else _index(dates.end)
    return range(_index(dates.start), end + 1)


def experience_months(entries: Iterable[Experience], today: date | None = None) -> int:
    """Distinct calendar months covered by ``entries``; overlaps count once."""
    today = today or date.today()
    covered: set[int] = set()
    for entry in entries:
        if entry.dates is not None:
            covered.update(_months(entry.dates, today))
    return len(covered)


def undated(entries: Iterable[Experience]) -> int:
    """Entries ``experience_months`` cannot count: their dates are not known to the month."""
    return sum(1 for entry in entries if entry.dates is None)


def months_to_years(months: int) -> float:
    return round(months / 12, 1)
