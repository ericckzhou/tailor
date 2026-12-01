from app.lexicon import default_lexicon
from app.tailor.posting import analyze_posting

POSTING = """\
Backend Engineer

About the role
You will build data services in Python and PostgreSQL.

Requirements
- 3+ years with Python and FastAPI
- Strong PostgreSQL skills

Nice to have
- Experience with Docker or Kubernetes
- React is a plus
"""


def weights(text: str) -> dict[str, float]:
    return {t.term: t.weight for t in analyze_posting(text, default_lexicon()).terms}


def test_finds_lexicon_terms() -> None:
    assert set(weights(POSTING)) == {"Python", "PostgreSQL", "FastAPI", "Docker", "Kubernetes", "React"}


def test_required_outweighs_nice_to_have() -> None:
    w = weights(POSTING)
    assert w["FastAPI"] > w["Docker"]
    assert w["Docker"] == w["Kubernetes"]


def test_repetition_raises_weight() -> None:
    w = weights(POSTING)
    assert w["Python"] > w["FastAPI"]  # both required; Python appears twice


def test_inline_preferred_marker_lowers_weight() -> None:
    w = weights("Requirements\n- Python\n- Go preferred\n")
    assert w["Go"] < w["Python"]


def test_required_flag() -> None:
    terms = {t.term: t for t in analyze_posting(POSTING, default_lexicon()).terms}
    assert terms["FastAPI"].required is True
    assert terms["React"].required is False


def test_terms_sorted_by_weight_then_name() -> None:
    terms = analyze_posting(POSTING, default_lexicon()).terms
    keys = [(-t.weight, t.term) for t in terms]
    assert keys == sorted(keys)


def test_empty_posting() -> None:
    assert analyze_posting("We value kindness.", default_lexicon()).terms == ()


def years(text: str) -> list[tuple[float, str | None, bool]]:
    return [(y.years, y.term, y.required) for y in analyze_posting(text, default_lexicon()).years]


def test_years_with_a_technology_name_it() -> None:
    assert years(POSTING) == [(3.0, "Python", True)]


def test_years_of_general_experience_name_no_technology() -> None:
    assert years("Requirements\n- 5+ years of professional software development experience\n") == [(5.0, None, True)]


def test_year_ranges_use_the_lower_bound() -> None:
    assert years("- 3-5 years of experience with Java\n- 2 to 4 years experience\n") == [(3.0, "Java", True), (2.0, None, True)]


def test_years_in_a_nice_to_have_section_are_optional() -> None:
    assert years("Nice to have\n- 2+ years with AWS\n") == [(2.0, "AWS", False)]


def test_years_not_about_experience_are_ignored() -> None:
    assert years("We were founded 10 years ago.\nOur team grew 3x in 2 years.\n") == []


def test_repeated_years_for_the_same_technology_keep_the_highest() -> None:
    assert years("- 2+ years with Python\n- 4+ years of Python experience\n") == [(4.0, "Python", True)]


def test_words_for_numbers_are_read() -> None:
    assert years("- Three or more years of experience with Go\n") == [(3.0, "Go", True)]
