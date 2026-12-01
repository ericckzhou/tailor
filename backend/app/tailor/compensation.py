"""Read the pay a job posting offers: "$120,000 – $150,000 a year", "CA$45/hr", "£60k".

Best-effort and deterministic, like ``app.tailor.job``: it only trusts amounts
with a currency (a symbol or a code), prefers lines that talk about pay, and
returns None when unsure. The guess only prefills a field the user can edit.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

__all__ = ["Compensation", "Period", "annual", "format_compensation", "guess_compensation"]

Period = Literal["year", "month", "hour"]

HOURS_PER_YEAR = 2080
_PER_YEAR: dict[str, int] = {"year": 1, "month": 12, "hour": HOURS_PER_YEAR}
# Plausible amounts per period; anything outside is not a salary (revenue, funding, a 401k).
_BOUNDS: dict[str, tuple[float, float]] = {"year": (10_000, 2_000_000), "month": (800, 200_000), "hour": (7, 1_000)}
MAX_LINE = 400


@dataclass(frozen=True)
class Compensation:
    minimum: float
    maximum: float
    currency: str  # ISO code: USD, CAD, EUR, GBP, ...
    period: Period


def annual(amount: float, period: Period) -> float:
    """``amount`` per ``period`` as a yearly figure (hourly assumes full time)."""
    return amount * _PER_YEAR[period]


_SYMBOLS = {"CA$": "CAD", "C$": "CAD", "US$": "USD", "A$": "AUD", "AU$": "AUD", "$": "USD", "£": "GBP", "€": "EUR", "₹": "INR"}
_CODES = ("USD", "CAD", "EUR", "GBP", "AUD", "INR", "CHF", "SGD", "NZD")
_SYMBOL = r"(?:CA\$|C\$|US\$|AU\$|A\$|\$|£|€|₹)"
_CODE = r"(?:" + "|".join(_CODES) + r")"
_NUMBER = r"\d{1,3}(?:[,\s]\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?"


def _amount_pattern(p: str) -> str:
    """One amount: optional symbol or code before, number, optional k, optional code after."""
    return (
        rf"(?:(?P<{p}sym>{_SYMBOL})\s?|(?P<{p}pre>{_CODE})\s?)?"
        rf"(?P<{p}num>{_NUMBER})(?![\d.,]?\d)(?:\s?(?P<{p}k>k)\b)?"
        rf"(?!\s?(?:million|billion|mil\b|bn\b|m\b|b\b|%|\+?\s*years?|yrs?))"
        rf"(?:\s?(?P<{p}post>{_CODE})\b)?"
    )


_RANGE_SEPARATOR = r"\s*(?:-|–|—|to|and)\s*"
_PAY = re.compile(_amount_pattern("a") + rf"(?:{_RANGE_SEPARATOR}" + _amount_pattern("b") + ")?", re.IGNORECASE)
_PAY_WORDS = re.compile(
    r"salary|compensation|\bpay\b|pay\s+range|base|wage|rate|per\s+(?:hour|year|annum|month)|/\s?(?:hr|hour|yr|year)"
    r"|hourly|annual|annually|\bOTE\b",
    re.IGNORECASE,
)
_HOUR = re.compile(r"/\s?h(?:ou)?r\b|per\s+hour|an\s+hour|hourly|\bhr\b", re.IGNORECASE)
_MONTH = re.compile(r"/\s?mo(?:nth)?\b|per\s+month|a\s+month|monthly", re.IGNORECASE)
_YEAR = re.compile(r"/\s?y(?:ea)?r\b|per\s+(?:year|annum)|a\s+year|annual|annually|yearly|salary", re.IGNORECASE)


def _amount(match: re.Match[str], prefix: str) -> float | None:
    text = match[f"{prefix}num"]
    if text is None:
        return None
    value = float(re.sub(r"[,\s]", "", text))
    return value * 1000 if match[f"{prefix}k"] else value


def _currency(match: re.Match[str], line: str) -> str | None:
    for prefix in ("a", "b"):
        for kind in ("pre", "post"):
            if code := match[f"{prefix}{kind}"]:
                return code.upper()
    for prefix in ("a", "b"):
        if symbol := match[f"{prefix}sym"]:
            currency = _SYMBOLS[symbol.upper()]
            if currency == "USD" and re.search(r"\bCAD\b|canadian", line, re.IGNORECASE):
                return "CAD"
            return currency
    return None


def _period(line: str, top: float) -> Period:
    if _HOUR.search(line):
        return "hour"
    if _MONTH.search(line):
        return "month"
    if _YEAR.search(line):
        return "year"
    return "hour" if top < 500 else "year"


def _from_line(line: str) -> Compensation | None:
    for match in _PAY.finditer(line):
        currency = _currency(match, line)
        low = _amount(match, "a")
        if currency is None or low is None:
            continue
        high = _amount(match, "b")
        if high is not None and match["ak"] is None and match["bk"] is not None and low < 1000:
            low *= 1000  # "$120-150k"
        high = high if high is not None else low
        low, high = min(low, high), max(low, high)
        period = _period(line, high)
        floor, ceiling = _BOUNDS[period]
        if floor <= low and high <= ceiling:
            return Compensation(minimum=low, maximum=high, currency=currency, period=period)
    return None


def guess_compensation(text: str) -> Compensation | None:
    """The pay the posting offers, or None. Lines that mention pay win over other lines."""
    lines = [line.strip()[:MAX_LINE] for line in text.splitlines() if line.strip()]
    ordered = [line for line in lines if _PAY_WORDS.search(line)] + [line for line in lines if not _PAY_WORDS.search(line)]
    for line in ordered:
        if found := _from_line(line):
            return found
    return None


_SIGNS = {"USD": "$", "CAD": "CA$", "GBP": "£", "EUR": "€", "AUD": "A$", "INR": "₹"}
_UNITS = {"year": "year", "month": "month", "hour": "hour"}


def _money(value: float, currency: str) -> str:
    sign = _SIGNS.get(currency)
    number = f"{value:,.0f}" if value == int(value) else f"{value:,.2f}"
    return f"{sign}{number}" if sign else f"{number} {currency}"


def format_compensation(pay: Compensation) -> str:
    """Text the parser reads back to the same value, e.g. "$120,000 – $150,000 / year"."""
    amount = _money(pay.minimum, pay.currency)
    if pay.maximum != pay.minimum:
        amount += f" – {_money(pay.maximum, pay.currency)}"
    return f"{amount} / {_UNITS[pay.period]}"
