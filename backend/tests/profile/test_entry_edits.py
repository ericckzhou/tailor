from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.latex.importer import import_resume
from app.lexicon import default_lexicon
from app.main import create_app
from app.models.resume import DateRange, Resume
from app.profile.entries import EntryError, EntryNotFound, edit_bullet, update_experience, update_project
from app.profile.store import ProfileStore
from app.profile.variants import WordingError, add_variant

PORT = 8765
UI = {"X-Tailor-Client": "ui"}
TODAY = date(2026, 11, 30)


@pytest.fixture
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


# -- headings ----------------------------------------------------------------
def test_update_experience_keeps_id_and_bullets(resume: Resume) -> None:
    job = resume.experience[0]
    updated = update_experience(
        resume, job.id, title=" Senior  Engineer ", company="Acme", location="Remote", dates=job.dates
    )
    changed = next(e for e in updated.experience if e.id == job.id)
    assert (changed.title, changed.company, changed.location) == ("Senior Engineer", "Acme", "Remote")
    assert changed.bullets == job.bullets
    assert [e.id for e in updated.experience] == [e.id for e in resume.experience]
    assert resume.experience[0].title == job.title  # original untouched


def test_changed_dates_move_entry_into_date_order(resume: Resume) -> None:
    if len(resume.experience) < 2:
        pytest.skip("needs two jobs")
    last = resume.experience[-1]
    updated = update_experience(
        resume, last.id, title=last.title, company=last.company, location=last.location,
        dates=DateRange(start="2099-01", end="present"),
    )
    assert updated.experience[0].id == last.id


def test_update_project(resume: Resume) -> None:
    project = resume.projects[0]
    updated = update_project(
        resume, project.id, name="Renamed", url="https://example.com", tech=["Go", " ", "Go"], dates=project.dates
    )
    changed = next(p for p in updated.projects if p.id == project.id)
    assert (changed.name, changed.url, changed.tech) == ("Renamed", "https://example.com", ("Go",))


def test_heading_kind_must_match(resume: Resume) -> None:
    project = resume.projects[0]
    with pytest.raises(EntryNotFound):
        update_experience(resume, project.id, title="x", company="y", location="z", dates=project.dates)


def test_heading_fields_are_validated(resume: Resume) -> None:
    project = resume.projects[0]
    with pytest.raises(EntryError, match="link"):
        update_project(resume, project.id, name="P", url="ftp://x", tech=[], dates=project.dates)


# -- bullet text ---------------------------------------------------------------
def test_edit_bullet_rederives_facts_and_keeps_wordings(resume: Resume) -> None:
    bullet = resume.experience[0].bullets[0]
    with_alt, _ = add_variant(resume, bullet.id, bullet.variants[0].text + " Again.", on=TODAY, lexicon=default_lexicon())
    updated = edit_bullet(with_alt, bullet.id, "Cut costs by **73%** using Rust.", on=TODAY, lexicon=default_lexicon())
    edited = next(b for b in updated.all_bullets() if b.id == bullet.id)
    assert edited.variants[0].text == "Cut costs by **73%** using Rust."
    assert edited.variants[0].is_approved and edited.variants[0].approval.by == "user"
    assert len(edited.variants) == 2
    assert any(c.kind == "metric" and c.value == "73%" for c in edited.claims)


def test_edit_bullet_unchanged_is_a_no_op(resume: Resume) -> None:
    bullet = resume.experience[0].bullets[0]
    assert edit_bullet(resume, bullet.id, f"  {bullet.variants[0].text} ", on=TODAY, lexicon=default_lexicon()) is resume


def test_edit_bullet_refuses_duplicate_and_unknown(resume: Resume) -> None:
    bullet = resume.experience[0].bullets[0]
    alt = bullet.variants[0].text + " Again."
    with_alt, _ = add_variant(resume, bullet.id, alt, on=TODAY, lexicon=default_lexicon())
    with pytest.raises(WordingError):
        edit_bullet(with_alt, bullet.id, alt, on=TODAY, lexicon=default_lexicon())
    with pytest.raises(EntryNotFound):
        edit_bullet(resume, "b.nope.1", "text", on=TODAY, lexicon=default_lexicon())


# -- API ---------------------------------------------------------------------
@pytest.fixture
def client(home, resume: Resume) -> TestClient:
    ProfileStore(home).save(resume)
    app = create_app(Settings(home=home, port=PORT), compiler=None)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def version(client: TestClient) -> str:
    return client.get("/api/profile").json()["profile_version"]


def test_put_experience(client: TestClient, resume: Resume) -> None:
    job = resume.experience[0]
    response = client.put(
        f"/api/profile/entries/experience/{job.id}",
        json={"profile_version": version(client), "title": "Lead", "company": "Acme", "location": "Remote",
              "start": job.dates.start, "end": "present"},
        headers=UI,
    )
    assert response.status_code == 200, response.text
    entry = next(e for e in response.json()["entries"] if e["id"] == job.id)
    assert (entry["title"], entry["org"], entry["dates"]["end"]) == ("Lead", "Acme", "present")


def test_put_project_with_bad_dates(client: TestClient, resume: Resume) -> None:
    project = resume.projects[0]
    response = client.put(
        f"/api/profile/entries/projects/{project.id}",
        json={"profile_version": version(client), "name": "P", "start": "2026-05", "end": "2026-01"},
        headers=UI,
    )
    assert response.status_code == 422


def test_put_wrong_kind_is_404(client: TestClient, resume: Resume) -> None:
    project = resume.projects[0]
    response = client.put(
        f"/api/profile/entries/experience/{project.id}",
        json={"profile_version": version(client), "title": "t", "company": "c", "location": "l",
              "start": "2020-01", "end": "present"},
        headers=UI,
    )
    assert response.status_code == 404


def test_put_bullet_text(client: TestClient, resume: Resume) -> None:
    bullet = resume.experience[0].bullets[0]
    response = client.put(
        f"/api/profile/bullets/{bullet.id}/text",
        json={"profile_version": version(client), "text": "Shipped a new **thing**."},
        headers=UI,
    )
    assert response.status_code == 200, response.text
    entry = response.json()["entries"][0]
    assert entry["bullets"][0]["text"] == "Shipped a new **thing**."


def test_put_bullet_text_stale_version(client: TestClient, resume: Resume) -> None:
    bullet = resume.experience[0].bullets[0]
    response = client.put(
        f"/api/profile/bullets/{bullet.id}/text", json={"profile_version": "0" * 16, "text": "x"}, headers=UI
    )
    assert response.status_code == 409
