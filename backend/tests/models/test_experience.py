from datetime import date

from app.models.experience import experience_months, months_to_years
from app.models.resume import DateRange, Experience

TODAY = date(2026, 12, 1)


def job(start: str, end: str) -> Experience:
    return Experience(
        id=f"exp.{start}", title="Engineer", company="Acme", location="Remote", dates=DateRange(start=start, end=end)
    )


def test_months_are_counted_inclusively() -> None:
    assert experience_months([job("2021-09", "2022-04")], TODAY) == 8


def test_present_counts_up_to_this_month() -> None:
    assert experience_months([job("2026-10", "present")], TODAY) == 3


def test_overlapping_jobs_count_once() -> None:
    assert experience_months([job("2020-01", "2020-12"), job("2020-07", "2021-06")], TODAY) == 18


def test_gaps_between_jobs_do_not_count() -> None:
    assert experience_months([job("2020-01", "2020-06"), job("2021-01", "2021-06")], TODAY) == 12


def test_no_jobs_is_no_experience() -> None:
    assert experience_months([], TODAY) == 0


def test_years_are_rounded_to_one_decimal() -> None:
    assert months_to_years(8) == 0.7
    assert months_to_years(24) == 2.0
