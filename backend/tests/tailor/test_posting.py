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
