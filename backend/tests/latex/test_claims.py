import pytest

from app.latex.claims import derive_claims, extract_metrics, infer_scope, number_words
from app.lexicon import default_lexicon


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Cut time by 35% for 12 analysts", ("35%", "12")),
        ("over 10,000+ notes", ("10,000+",)),
        ("Recall@5 up +18%", ("5", "+18%")),
        ("a 3-person team", ("3",)),
        ("saved $5 and 2.5x faster", ("$5", "2.5x")),
        ("served 3M requests", ("3M",)),
        ("x86 and v2 builds", ()),
        ("cost dropped -20% overall", ("-20%",)),
        ("items 3, 4 and 5", ("3", "4", "5")),
    ],
)
def test_extract_metrics(text: str, expected: tuple[str, ...]) -> None:
    assert extract_metrics(text) == expected


@pytest.mark.parametrize(
    ("text", "level"),
    [
        ("Led a team of four", "led"),
        ("Mentored two interns", "led"),
        ("Architected the ingestion layer", "owned"),
        ("Helped migrate the database", "contributed"),
        ("Contributed fixes upstream", "contributed"),
        ("Built a CLI", "built"),
        ("Cut costs by half", "built"),
        ("", "built"),
        ("Built X and led a team", "built"),  # the leading verb only; stated_scope looks further
    ],
)
def test_infer_scope(text: str, level: str) -> None:
    assert infer_scope(text) == level


def test_bullet_without_tech_has_no_tech_claim() -> None:
    claims = derive_claims("b.x.1", "Organized 3 workshops", default_lexicon())
    assert [c.kind for c in claims] == ["metric", "scope"]
    assert [c.id for c in claims] == ["b.x.1.m1", "b.x.1.s1"]


def test_number_words_are_metrics() -> None:
    text = "Doubled throughput for a team of five, one of the first"
    assert extract_metrics(text) == ()
    assert number_words(text) == ("double", "five")
    assert [c.value for c in derive_claims("b.x.1", text, default_lexicon()) if c.kind == "metric"] == ["double", "five"]


def test_number_words_have_one_form_and_skip_lookalikes() -> None:
    assert number_words("twice, doubling, Thousands, tenfold") == ("double", "double", "thousand", "tenfold")
    assert number_words("scaffold a manifold, unfold it") == ()
