import hashlib

import pytest
from pydantic import ValidationError

from app.models.resume import (
    Approval,
    Bullet,
    DateRange,
    Header,
    MetricClaim,
    Project,
    Resume,
    ScopeClaim,
    TechClaim,
    Variant,
)


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _bullet(bid: str = "b.p.1", text: str = "Built **3** things.") -> Bullet:
    return Bullet(
        id=bid,
        claims=(
            MetricClaim(id=f"{bid}.m1", value="3"),
            TechClaim(id=f"{bid}.t1", values=("Python",)),
            ScopeClaim(id=f"{bid}.s1", level="built"),
        ),
        variants=(
            Variant(id="v1", text=text, approval=Approval(at="2026-11-30", by="import", sha256=_sha(text))),
        ),
    )


def _resume(*bullets: Bullet) -> Resume:
    return Resume(
        header=Header(name="A", location="X", email="a@example.com"),
        projects=(
            Project(
                id="proj.p",
                name="P",
                tech=("Python",),
                dates=DateRange(start="2023-01", end="present"),
                bullets=bullets or (_bullet(),),
            ),
        ),
    )


def test_minimal_resume_is_valid() -> None:
    resume = _resume()
    assert resume.schema_version == 1
    assert resume.sections.experience == "Experience"


def test_invalid_id_is_rejected() -> None:
    with pytest.raises(ValidationError):
        _bullet(bid="Bad ID")


def test_duplicate_bullet_ids_are_rejected() -> None:
    with pytest.raises(ValidationError, match="duplicate id"):
        _resume(_bullet("b.p.1"), _bullet("b.p.1"))


def test_duplicate_variant_ids_within_bullet_are_rejected() -> None:
    text = "x"
    approval = Approval(at="2026-11-30", by="user", sha256=_sha(text))
    with pytest.raises(ValidationError, match="duplicate variant"):
        Bullet(
            id="b.x",
            claims=(),
            variants=(Variant(id="v1", text=text, approval=approval), Variant(id="v1", text=text)),
        )


def test_bullet_needs_at_least_one_variant() -> None:
    with pytest.raises(ValidationError):
        Bullet(id="b.x", claims=(), variants=())


def test_models_are_immutable() -> None:
    resume = _resume()
    with pytest.raises(ValidationError):
        resume.header.name = "changed"  # type: ignore[misc]


def test_variant_edited_after_approval_is_not_approved() -> None:
    approved = Variant(id="v1", text="a", approval=Approval(at="2026-11-30", by="user", sha256=_sha("a")))
    edited = approved.model_copy(update={"text": "b"})
    assert approved.is_approved
    assert not edited.is_approved
    assert not Variant(id="v2", text="a").is_approved


@pytest.mark.parametrize("bad", ["2021-13", "21-01", "2021-1", "now"])
def test_bad_dates_rejected(bad: str) -> None:
    with pytest.raises(ValidationError):
        DateRange(start=bad, end="present")


def test_date_range_must_not_end_before_start() -> None:
    with pytest.raises(ValidationError):
        DateRange(start="2022-05", end="2021-01")
