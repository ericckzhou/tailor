import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.latex.importer import import_resume
from app.latex.render import render_resume
from app.main import create_app
from app.models.resume import Resume
from app.profile.skills import SkillsError, SkillsInput, set_skills
from app.profile.store import ProfileStore

PORT = 8765
UI = {"X-Tailor-Client": "ui"}


@pytest.fixture
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


def keep_all(resume: Resume) -> list[SkillsInput]:
    return [SkillsInput(id=c.id, label=c.label, items=c.items) for c in resume.skills]


# -- set_skills --------------------------------------------------------------
def test_unchanged_input_keeps_section(resume: Resume) -> None:
    assert set_skills(resume, keep_all(resume)).skills == resume.skills


def test_rename_reorder_and_edit_keep_ids(resume: Resume) -> None:
    first, second, *rest = keep_all(resume)
    renamed = SkillsInput(id=first.id, label="Programming  Languages", items=(" Go ", "Python"))
    updated = set_skills(resume, [second, renamed, *rest])
    assert [c.id for c in updated.skills] == [second.id, first.id, *(c.id for c in rest)]
    assert updated.skills[1].label == "Programming Languages"
    assert updated.skills[1].items == ("Go", "Python")
    assert resume.skills[0].label != "Programming Languages"  # original untouched


def test_new_category_gets_fresh_id(resume: Resume) -> None:
    updated = set_skills(resume, [*keep_all(resume), SkillsInput(label="Languages!", items=("Go",), id=None)])
    new = updated.skills[-1]
    assert new.id.startswith("skill.languages") and new.id not in {c.id for c in resume.skills}


def test_remove_category_and_all(resume: Resume) -> None:
    updated = set_skills(resume, keep_all(resume)[1:])
    assert len(updated.skills) == len(resume.skills) - 1
    assert "Technical Skills" not in render_resume(set_skills(resume, []))


def test_blank_items_are_dropped(resume: Resume) -> None:
    updated = set_skills(resume, [SkillsInput(label="Tools", items=("Git", "  ", "Docker"))])
    assert updated.skills[0].items == ("Git", "Docker")


@pytest.mark.parametrize(
    ("categories", "message"),
    [
        ([SkillsInput(label="  ", items=("Go",))], "needs a name"),
        ([SkillsInput(label="Tools", items=())], "no skills"),
        ([SkillsInput(label="Tools", items=("a, b",))], "comma"),
        ([SkillsInput(label="Tools", items=("Go", "go"))], "twice"),
        ([SkillsInput(label="Tools", items=("Go",)), SkillsInput(label="tools", items=("Git",))], "two categories"),
        ([SkillsInput(label="Tools", items=("Go",), id="skill.nope")], "unknown"),
        ([SkillsInput(label="Tools", items=("x" * 81,))], "longer"),
    ],
)
def test_invalid_input_is_refused(resume: Resume, categories: list[SkillsInput], message: str) -> None:
    with pytest.raises(SkillsError, match=message):
        set_skills(resume, categories)


def test_same_id_twice_is_refused(resume: Resume) -> None:
    first = keep_all(resume)[0]
    with pytest.raises(SkillsError, match="listed twice"):
        set_skills(resume, [first, SkillsInput(id=first.id, label="Other", items=("Go",))])


# -- API ---------------------------------------------------------------------
@pytest.fixture
def client(home, resume: Resume) -> TestClient:
    ProfileStore(home).save(resume)
    app = create_app(Settings(home=home, port=PORT), compiler=None)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def version(client: TestClient) -> str:
    return client.get("/api/profile").json()["profile_version"]


def test_bank_lists_skills(client: TestClient, resume: Resume) -> None:
    skills = client.get("/api/profile/bullets").json()["skills"]
    assert [s["id"] for s in skills] == [c.id for c in resume.skills]
    assert skills[0]["items"] == list(resume.skills[0].items)


def test_put_skills_saves_and_returns_bank(client: TestClient, home) -> None:
    current = client.get("/api/profile/bullets").json()["skills"]
    categories = [{**current[0], "items": ["Rust", *current[0]["items"]]}, {"label": "Spoken", "items": ["French"]}]
    response = client.put(
        "/api/profile/skills", json={"profile_version": version(client), "categories": categories}, headers=UI
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["profile_version"] == version(client)
    assert [s["label"] for s in body["skills"]] == [current[0]["label"], "Spoken"]
    assert body["entries"]
    saved = ProfileStore(home).load()
    assert saved is not None and saved.skills[0].items[0] == "Rust"
    assert client.get("/api/profile").json()["summary"]["counts"]["skill_categories"] == 2


def test_put_skills_refuses_stale_version(client: TestClient) -> None:
    response = client.put(
        "/api/profile/skills", json={"profile_version": "0" * 16, "categories": []}, headers=UI
    )
    assert response.status_code == 409


def test_put_skills_reports_invalid_input(client: TestClient) -> None:
    response = client.put(
        "/api/profile/skills",
        json={"profile_version": version(client), "categories": [{"label": "Tools", "items": []}]},
        headers=UI,
    )
    assert response.status_code == 422
    assert "no skills" in response.json()["detail"]


def test_put_skills_requires_ui_header(client: TestClient) -> None:
    response = client.put("/api/profile/skills", json={"profile_version": version(client), "categories": []})
    assert response.status_code == 403
