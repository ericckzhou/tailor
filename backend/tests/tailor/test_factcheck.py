import pytest

from app.lexicon import default_lexicon
from app.latex.importer import import_resume
from app.models.resume import Bullet
from app.tailor.factcheck import check_claims, check_wording


@pytest.fixture(scope="module")
def bullet(sample_tex: str) -> Bullet:
    resume = import_resume(sample_tex, approved_at="2026-11-30")
    return next(b for b in resume.all_bullets() if b.id == "b.acme-analytics.1")


def kinds(bullet: Bullet, text: str) -> list[str]:
    return [v.kind for v in check_wording(bullet, text, default_lexicon())]


def test_original_wording_passes(bullet: Bullet) -> None:
    assert kinds(bullet, bullet.variants[0].text) == []


def test_reworded_with_same_facts_passes(bullet: Bullet) -> None:
    text = "Built a **FastAPI** caching layer over PostgreSQL on AWS, cutting report time by 35%."
    assert kinds(bullet, text) == []


def test_dropping_facts_is_allowed(bullet: Bullet) -> None:
    assert kinds(bullet, "Sped up reporting by caching PostgreSQL queries.") == []


def test_new_or_changed_number_is_flagged(bullet: Bullet) -> None:
    violations = check_wording(bullet, "Cut report generation time by 45% with FastAPI.", default_lexicon())
    assert [(v.kind, v.value) for v in violations] == [("metric", "45%")]


def test_unclaimed_technology_is_flagged(bullet: Bullet) -> None:
    violations = check_wording(bullet, "Cut report time by 35% with Kubernetes and Redis.", default_lexicon())
    assert sorted((v.kind, v.value) for v in violations) == [("tech", "Kubernetes"), ("tech", "Redis")]


@pytest.mark.parametrize("verb", ["Led", "Architected", "Owned"])
def test_inflated_scope_is_flagged(bullet: Bullet, verb: str) -> None:
    assert kinds(bullet, f"{verb} a FastAPI caching service, cutting report time by 35%.") == ["scope"]


def test_humbler_scope_is_allowed(bullet: Bullet) -> None:
    assert kinds(bullet, "Helped cache PostgreSQL queries, cutting report time by 35%.") == []


def test_violation_has_readable_message(bullet: Bullet) -> None:
    (violation,) = check_wording(bullet, "Led the caching work.", default_lexicon())
    assert "led" in violation.message and "built" in violation.message


def test_extra_tech_allows_only_the_confirmed_terms(bullet: Bullet) -> None:
    text = "Cut report time by 35% with TDD, caching PostgreSQL queries behind FastAPI on AWS and Kubernetes."
    found = check_wording(bullet, text, default_lexicon(), extra_tech={"TDD"})
    assert [(v.kind, v.value) for v in found] == [("tech", "Kubernetes")]


def test_extra_tech_also_allows_the_terms_it_is_made_of(bullet: Bullet) -> None:
    lexicon = default_lexicon()
    assert lexicon.parts("LLM Evaluation") == {"LLM"}
    assert lexicon.parts("TDD") == frozenset() and lexicon.parts("nope") == frozenset()
    text = "Cut report time by 35% with an LLM evaluation harness over PostgreSQL."
    assert {v.value for v in check_wording(bullet, text, lexicon)} == {"LLM Evaluation", "LLM"}
    assert check_wording(bullet, text, lexicon, extra_tech={"LLM Evaluation"}) == ()


@pytest.mark.parametrize(("recorded", "stated"), [("10+", "over 10 features"), ("+18%", "improved it by 18%")])
def test_a_number_without_its_plus_sign_is_backed(recorded: str, stated: str) -> None:
    # "10+" already says "at least 10", so a plain 10 claims no more than the bullet.
    assert check_claims(stated, default_lexicon(), metrics={recorded}, tech=(), scope="built", stated="built") == ()


def test_a_plus_sign_the_bullet_does_not_record_is_flagged() -> None:
    violations = check_claims("over 10+ features", default_lexicon(), metrics={"10"}, tech=(), scope="built", stated="built")
    assert [(v.kind, v.value) for v in violations] == [("metric", "10+")]


def test_ownership_mid_sentence_is_flagged(bullet: Bullet) -> None:
    assert kinds(bullet, "Built a FastAPI caching service and led a team, cutting report time by 35%.") == ["scope"]


def test_ownership_word_the_bullet_itself_uses_is_allowed() -> None:
    from app.latex.claims import derive_claims
    from app.models.resume import Variant

    text = "Built a managed Kafka service for billing"
    own = Bullet(id="b.x.1", claims=derive_claims("b.x.1", text, default_lexicon()), variants=(Variant(id="v1", text=text),))
    assert kinds(own, "Built a managed billing service on Kafka") == []
    assert kinds(own, "Led the billing service on Kafka") == ["scope"]


@pytest.mark.parametrize("text", ["Doubled report speed with a FastAPI cache.", "Cut report time by forty percent."])
def test_numbers_in_words_are_flagged(bullet: Bullet, text: str) -> None:
    assert kinds(bullet, text) == ["metric"]


def test_a_name_the_lexicon_does_not_know_is_flagged(bullet: Bullet) -> None:
    violations = check_wording(bullet, "Built a caching layer in Elixir, cutting report time by 35%.", default_lexicon())
    assert [(v.kind, v.value) for v in violations] == [("tech", "Elixir")]


def test_capitalised_first_words_and_known_names_pass(bullet: Bullet) -> None:
    assert kinds(bullet, "Cached PostgreSQL reports on AWS. Report time fell by 35%.") == []


def test_number_words_the_bullet_states_pass_in_any_form() -> None:
    from app.latex.claims import derive_claims
    from app.models.resume import Variant

    text = "Doubled throughput of the billing service"
    own = Bullet(id="b.x.1", claims=derive_claims("b.x.1", text, default_lexicon()), variants=(Variant(id="v1", text=text),))
    assert kinds(own, "Doubling billing service throughput") == []
    assert kinds(own, "Tripled billing service throughput") == ["metric"]


def test_words_that_only_look_like_numbers_pass(bullet: Bullet) -> None:
    assert kinds(bullet, "Built a FastAPI caching layer to scaffold reports, cutting report time by 35%.") == []


def test_a_known_name_inside_a_hyphenated_word_passes(bullet: Bullet) -> None:
    assert kinds(bullet, "Built a FastAPI-based cache on PostgreSQL, cutting report time by 35%.") == []
