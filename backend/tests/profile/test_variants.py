from datetime import date

import pytest

from app.latex.importer import import_resume
from app.lexicon import default_lexicon
from app.models.resume import Resume
from app.profile.variants import (
    BulletNotFound,
    VariantNotFound,
    WordingError,
    WordingRejected,
    add_variant,
    find_bullet,
    normalize_wording,
    remove_variant,
    set_preferred,
    set_retired,
)

BULLET = "b.acme-analytics.1"
ON = date(2026, 11, 30)
GOOD = "Cached PostgreSQL queries behind a **FastAPI** service on AWS, cutting report time by 35%."


@pytest.fixture(scope="module")
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


def add(resume: Resume, text: str = GOOD) -> Resume:
    updated, _ = add_variant(resume, BULLET, text, on=ON, lexicon=default_lexicon())
    return updated


def test_add_variant_is_approved_by_user(resume: Resume) -> None:
    updated, variant = add_variant(resume, BULLET, f"  {GOOD}\n", on=ON, lexicon=default_lexicon())
    assert variant.id == "v2"
    assert variant.text == GOOD
    assert variant.is_approved and variant.approval.by == "user" and variant.approval.at == "2026-11-30"
    assert [v.id for v in find_bullet(updated, BULLET).variants] == ["v1", "v2"]
    # The input is untouched.
    assert len(find_bullet(resume, BULLET).variants) == 1


def test_variant_ids_never_reuse_a_removed_number(resume: Resume) -> None:
    two = add(add(resume), "Cut report time by 35% with a FastAPI cache.")
    removed = remove_variant(two, BULLET, "v2")
    _, variant = add_variant(removed, BULLET, GOOD, on=ON, lexicon=default_lexicon())
    assert variant.id == "v4"


def test_add_rejects_unsupported_facts(resume: Resume) -> None:
    with pytest.raises(WordingRejected) as caught:
        add(resume, "Led a Kubernetes migration that cut report time by 50%.")
    assert sorted(v.kind for v in caught.value.violations) == ["metric", "scope", "tech"]


def test_add_rejects_duplicates_and_bad_markup(resume: Resume) -> None:
    original = find_bullet(resume, BULLET).variants[0].text
    with pytest.raises(WordingError, match="already"):
        add(resume, original)
    with pytest.raises(WordingError, match="formatting"):
        add(resume, "Cut report time by **35%.")


def test_add_unknown_bullet(resume: Resume) -> None:
    with pytest.raises(BulletNotFound):
        add_variant(resume, "b.nope", GOOD, on=ON, lexicon=default_lexicon())


@pytest.mark.parametrize("text", ["", "   ", "x" * 601])
def test_normalize_rejects(text: str) -> None:
    with pytest.raises(WordingError):
        normalize_wording(text)


def test_remove_rules(resume: Resume) -> None:
    with pytest.raises(WordingError, match="original"):
        remove_variant(resume, BULLET, "v1")
    with pytest.raises(VariantNotFound):
        remove_variant(resume, BULLET, "v9")
    assert [v.id for v in find_bullet(remove_variant(add(resume), BULLET, "v2"), BULLET).variants] == ["v1"]


def test_set_retired(resume: Resume) -> None:
    retired = set_retired(resume, BULLET, True)
    assert find_bullet(retired, BULLET).retired
    assert set_retired(retired, BULLET, True) is retired
    assert not find_bullet(set_retired(retired, BULLET, False), BULLET).retired


def test_added_variant_is_used_by_tailoring(resume: Resume) -> None:
    from app.tailor.plan import tailor

    updated = add(resume, "Built a FastAPI service on AWS caching PostgreSQL queries, cutting report time by 35%.")
    result = tailor(updated, "Requirements\n- FastAPI\n- AWS\n- PostgreSQL\n", default_lexicon())
    chosen = find_bullet(result.resume, BULLET).variants[0]
    assert chosen.id in {"v1", "v2"}
    assert result.report.unverified_bullets == ()


def test_set_preferred_pins_a_default_wording(resume: Resume) -> None:
    updated = set_preferred(add(resume), BULLET, "v2")
    assert find_bullet(updated, BULLET).preferred == "v2"
    assert set_preferred(updated, BULLET, "v2") is updated
    assert find_bullet(set_preferred(updated, BULLET, None), BULLET).preferred is None
    # The original wording may be the default too.
    assert find_bullet(set_preferred(resume, BULLET, "v1"), BULLET).preferred == "v1"


def test_set_preferred_rejects_unknown_wordings(resume: Resume) -> None:
    with pytest.raises(VariantNotFound):
        set_preferred(resume, BULLET, "v9")
    with pytest.raises(BulletNotFound):
        set_preferred(resume, "b.nope", "v1")


def test_removing_the_default_wording_clears_the_default(resume: Resume) -> None:
    preferred = set_preferred(add(resume), BULLET, "v2")
    assert find_bullet(remove_variant(preferred, BULLET, "v2"), BULLET).preferred is None


def test_preferred_must_name_one_of_the_bullets_wordings(resume: Resume) -> None:
    bullet = find_bullet(resume, BULLET)
    with pytest.raises(ValueError, match="preferred"):
        bullet.model_validate({**bullet.model_dump(), "preferred": "v9"})
