import pytest

from app.tailor.plan import OPTIONAL_SHARE, TermMatch, coverage


def term(name: str, *, required: bool, shown: bool, weight: float = 1.0) -> TermMatch:
    return TermMatch(name, weight, required, ("b.1",) if shown else ())


def test_no_terms_scores_zero() -> None:
    assert coverage(()) == 0.0


def test_missing_optional_costs_at_most_its_share_of_the_optional_pool() -> None:
    # Two required terms shown, four of five optional terms shown (the C++ case).
    matches = [
        term("Code Review", required=True, shown=True),
        term("Unit Testing", required=True, shown=True),
        *(term(t, required=False, shown=True, weight=0.5) for t in ("C", "Git", "Java", "Python")),
        term("C++", required=False, shown=False, weight=0.5),
    ]
    assert coverage(matches) == pytest.approx(1 - OPTIONAL_SHARE / 5)


def test_missing_required_costs_more_than_missing_optional() -> None:
    base = [term("Go", required=True, shown=True), term("Rust", required=False, shown=True, weight=0.5)]
    no_required = [term("SQL", required=True, shown=False), *base]
    no_optional = [term("SQL", required=False, shown=False, weight=0.5), *base]
    assert coverage(no_required) < coverage(no_optional)


def test_many_optional_terms_cannot_outweigh_the_required_ones() -> None:
    matches = [
        term("Go", required=True, shown=True),
        *(term(f"opt{i}", required=False, shown=False, weight=0.5) for i in range(10)),
    ]
    assert coverage(matches) == pytest.approx(1 - OPTIONAL_SHARE)


def test_only_optional_terms_use_the_whole_scale() -> None:
    matches = [term("A", required=False, shown=True), term("B", required=False, shown=False)]
    assert coverage(matches) == pytest.approx(0.5)


def test_only_required_terms_use_the_whole_scale() -> None:
    matches = [term("A", required=True, shown=True, weight=2.0), term("B", required=True, shown=False)]
    assert coverage(matches) == pytest.approx(2 / 3, abs=1e-4)  # scores are rounded to 4 places
