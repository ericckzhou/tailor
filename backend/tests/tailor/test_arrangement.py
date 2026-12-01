import pytest
from pydantic import ValidationError

from app.latex.importer import import_resume
from app.lexicon import default_lexicon
from app.models.resume import Resume
from app.tailor.arrangement import MAX_ARRANGED, Arrangement
from app.tailor.plan import TailorOptions, tailor

FRONTEND = """\
Frontend Engineer
Requirements
- React and TypeScript
- Testing with Jest
Nice to have
- Express.js
"""


@pytest.fixture(scope="module")
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


def run(resume: Resume, arrangement: Arrangement, posting: str = FRONTEND, **options):
    return tailor(resume, posting, default_lexicon(), TailorOptions(**options), arrangement=arrangement)


def project_ids(result) -> list[str]:
    return [p.id for p in result.resume.projects]


def bullets_of(result, entry_id: str) -> list[str]:
    entry = next(e for e in (*result.resume.experience, *result.resume.projects) if e.id == entry_id)
    return [b.id for b in entry.bullets]


def test_no_arrangement_keeps_relevance_order(resume: Resume) -> None:
    assert project_ids(run(resume, Arrangement())) == ["proj.trail-planner", "proj.notebook"]


def test_user_project_order_wins_over_relevance(resume: Resume) -> None:
    result = run(resume, Arrangement(projects=["proj.notebook", "proj.trail-planner"]))
    assert project_ids(result) == ["proj.notebook", "proj.trail-planner"]


def test_unplaced_projects_follow_placed_ones(resume: Resume) -> None:
    assert project_ids(run(resume, Arrangement(projects=["proj.notebook"]))) == ["proj.notebook", "proj.trail-planner"]


def test_user_bullet_order_within_an_entry(resume: Resume) -> None:
    arrangement = Arrangement(bullets={"exp.acme-analytics": ["b.acme-analytics.2", "b.acme-analytics.1"]})
    assert bullets_of(run(resume, arrangement, "We value kindness."), "exp.acme-analytics") == [
        "b.acme-analytics.2",
        "b.acme-analytics.1",
    ]


def test_bullets_of_another_entry_are_ignored(resume: Resume) -> None:
    arrangement = Arrangement(bullets={"exp.acme-analytics": ["b.notebook.2", "b.acme-analytics.2"]})
    result = run(resume, arrangement, "We value kindness.")
    assert bullets_of(result, "exp.acme-analytics") == ["b.acme-analytics.2", "b.acme-analytics.1"]
    assert bullets_of(result, "proj.notebook") == ["b.notebook.1", "b.notebook.2"]


def test_experience_keeps_date_order(resume: Resume) -> None:
    result = run(resume, Arrangement(projects=["exp.widget-co", "exp.acme-analytics"]))
    assert [e.id for e in result.resume.experience] == ["exp.acme-analytics", "exp.widget-co"]


def test_limit_cuts_from_the_bottom_of_the_user_order(resume: Resume) -> None:
    result = run(resume, Arrangement(projects=["proj.notebook"]), max_projects=1)
    assert project_ids(result) == ["proj.notebook"]
    assert result.report.dropped_entries == ("proj.trail-planner",)


def test_hidden_entries_and_bullets_are_left_out(resume: Resume) -> None:
    result = run(resume, Arrangement(hidden=["proj.trail-planner", "b.notebook.1", "exp.widget-co"]))
    assert project_ids(result) == ["proj.notebook"]
    assert bullets_of(result, "proj.notebook") == ["b.notebook.2"]
    assert [e.id for e in result.resume.experience] == ["exp.acme-analytics"]
    assert set(result.report.hidden) == {"proj.trail-planner", "b.notebook.1", "exp.widget-co"}
    assert "proj.trail-planner" not in result.report.dropped_entries
    assert "b.notebook.1" not in result.report.dropped_bullets


def test_kept_project_survives_the_limit(resume: Resume) -> None:
    result = run(resume, Arrangement(kept=["proj.notebook"]), max_projects=1)
    assert project_ids(result) == ["proj.notebook"]
    assert result.report.dropped_entries == ("proj.trail-planner",)


def test_kept_items_may_exceed_the_limit(resume: Resume) -> None:
    result = run(resume, Arrangement(kept=["proj.notebook", "proj.trail-planner"]), max_projects=1)
    assert project_ids(result) == ["proj.trail-planner", "proj.notebook"]
    assert result.report.dropped_entries == ()


def test_kept_bullet_survives_the_limit(resume: Resume) -> None:
    result = run(resume, Arrangement(kept=["b.acme-analytics.2"]), "We value kindness.", max_bullets_per_entry=1)
    assert bullets_of(result, "exp.acme-analytics") == ["b.acme-analytics.2"]
    assert "b.acme-analytics.1" in result.report.dropped_bullets


def test_kept_experience_survives_the_limit(resume: Resume) -> None:
    result = run(resume, Arrangement(kept=["exp.widget-co"]), "Requirements\n- C# and ASP.NET\n", max_experience=1)
    assert [e.id for e in result.resume.experience] == ["exp.widget-co"]


def test_unknown_ids_are_ignored(resume: Resume) -> None:
    arrangement = Arrangement(projects=["proj.gone"], bullets={"proj.gone": ["b.gone"]}, hidden=["b.gone"], kept=["x"])
    assert project_ids(run(resume, arrangement)) == ["proj.trail-planner", "proj.notebook"]


@pytest.mark.parametrize(
    "data",
    [
        {"projects": ["proj.a", "proj.a"]},
        {"bullets": {"proj.a": ["b.1", "b.1"]}},
        {"hidden": ["b.1"], "kept": ["b.1"]},
        {"projects": ["Not An Id"]},
        {"projects": [f"p{i}" for i in range(MAX_ARRANGED + 1)]},
        {"order": []},
    ],
)
def test_invalid_arrangements_are_rejected(data: dict) -> None:
    with pytest.raises(ValidationError):
        Arrangement.model_validate(data)
