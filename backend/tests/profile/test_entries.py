from datetime import date

import pytest

from app.latex.importer import import_resume
from app.latex.render import render_resume
from app.lexicon import default_lexicon
from app.models.resume import DateRange, Resume
from app.profile.entries import (
    EntryError,
    EntryNotFound,
    add_bullet,
    add_experience,
    add_project,
    remove_bullet,
    remove_entry,
)
from app.profile.variants import WordingError

TODAY = date(2026, 11, 30)
LEX = default_lexicon()


@pytest.fixture
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


def test_add_project_creates_approved_bullets_with_claims(resume: Resume) -> None:
    updated, project_id = add_project(
        resume,
        name="Tracker",
        url="https://github.com/me/tracker",
        tech=("Python", "Redis"),
        dates=DateRange(start="2026-01", end="present"),
        bullets=("Built a Redis cache that cut API latency by 40%.",),
        on=TODAY,
        lexicon=LEX,
    )
    assert project_id == "proj.tracker"
    project = next(p for p in updated.projects if p.id == project_id)
    bullet = project.bullets[0]
    assert bullet.id == "b.tracker.1"
    assert bullet.variants[0].is_approved and bullet.variants[0].approval.by == "user"
    kinds = {c.kind for c in bullet.claims}
    assert kinds == {"metric", "tech", "scope"}
    assert len(resume.projects) + 1 == len(updated.projects)
    render_resume(updated)  # renders without error


def test_add_experience_is_placed_by_date(resume: Resume) -> None:
    updated, exp_id = add_experience(
        resume,
        title="Engineer",
        company="Newco",
        location="Remote",
        dates=DateRange(start="2030-01", end="present"),
        bullets=("Shipped features in Python.", "Led a team of 3 engineers."),
        on=TODAY,
        lexicon=LEX,
    )
    assert updated.experience[0].id == exp_id == "exp.newco"
    assert [b.id for b in updated.experience[0].bullets] == ["b.newco.1", "b.newco.2"]

    older, old_id = add_experience(
        resume, title="Intern", company="Oldco", location="Toronto",
        dates=DateRange(start="1990-01", end="1990-06"), bullets=(), on=TODAY, lexicon=LEX,
    )
    assert older.experience[-1].id == old_id


def test_ids_never_collide(resume: Resume) -> None:
    existing = resume.projects[0]
    updated, project_id = add_project(
        resume, name=existing.name, url=None, tech=(), dates=existing.dates, bullets=("Wrote docs.",),
        on=TODAY, lexicon=LEX,
    )
    assert project_id != existing.id and project_id.startswith(existing.id)
    Resume.model_validate(updated.model_dump())


def test_add_bullet_numbers_after_existing(resume: Resume) -> None:
    entry = resume.experience[0]
    updated, bullet_id = add_bullet(resume, entry.id, "Wrote **unit tests** in Python.", on=TODAY, lexicon=LEX)
    slug = entry.id.split(".", 1)[1]
    assert bullet_id == f"b.{slug}.{len(entry.bullets) + 1}"
    assert updated.experience[0].bullets[-1].id == bullet_id


def test_add_bullet_rejects_duplicates_and_bad_markup(resume: Resume) -> None:
    entry = resume.experience[0]
    with pytest.raises(WordingError):
        add_bullet(resume, entry.id, entry.bullets[0].variants[0].text, on=TODAY, lexicon=LEX)
    with pytest.raises(WordingError):
        add_bullet(resume, entry.id, "**broken", on=TODAY, lexicon=LEX)
    with pytest.raises(EntryNotFound):
        add_bullet(resume, "exp.nope", "Did things.", on=TODAY, lexicon=LEX)


def test_heading_fields_are_validated(resume: Resume) -> None:
    dates = DateRange(start="2026-01", end="present")
    with pytest.raises(EntryError):
        add_project(resume, name="  ", url=None, tech=(), dates=dates, bullets=(), on=TODAY, lexicon=LEX)
    with pytest.raises(EntryError):
        add_project(resume, name="X", url="javascript:alert(1)", tech=(), dates=dates, bullets=(), on=TODAY, lexicon=LEX)
    with pytest.raises(EntryError):
        add_project(resume, name="X", url="https://a.b/{x}", tech=(), dates=dates, bullets=(), on=TODAY, lexicon=LEX)


def test_remove_entry_and_bullet(resume: Resume) -> None:
    project = resume.projects[0]
    without = remove_entry(resume, project.id)
    assert all(p.id != project.id for p in without.projects)
    entry = resume.experience[0]
    trimmed = remove_bullet(resume, entry.bullets[0].id)
    assert [b.id for b in trimmed.experience[0].bullets] == [b.id for b in entry.bullets[1:]]
    with pytest.raises(EntryNotFound):
        remove_entry(resume, "proj.missing")
    with pytest.raises(EntryNotFound):
        remove_bullet(resume, "b.missing.1")
