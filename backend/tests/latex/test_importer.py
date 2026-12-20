import hashlib
import re

import pytest

from app.latex.importer import TexImportError, import_resume

APPROVED_AT = "2026-11-30"
ID_RE = re.compile(r"^[a-z0-9]+(?:[.-][a-z0-9]+)*$")


@pytest.fixture
def resume(sample_tex: str):
    return import_resume(sample_tex, approved_at=APPROVED_AT)


def test_header(resume) -> None:
    h = resume.header
    assert h.name == "Alex Example"
    assert h.location == "Springfield, ON, Canada"
    assert h.phone == "(555)-010-0199"
    assert h.email == "alex@example.com"
    assert [(link.label, link.url) for link in h.links] == [
        ("LinkedIn", "https://linkedin.example/in/alex-example"),
        ("GitHub", "https://github.example/alex-example"),
    ]


def test_section_titles_are_preserved(resume) -> None:
    s = resume.sections
    assert (s.education, s.experience, s.projects, s.skills) == (
        "Education",
        "Experience",
        "Projects",
        "Technical Skills",
    )


def test_education(resume) -> None:
    (edu,) = resume.education
    assert edu.school == "Example University"
    assert edu.degree == "Bachelor of Science in Computer Science"
    assert (edu.dates.start, edu.dates.end) == ("2018-09", "2022-05")


def test_experience_fields_and_dash_location(resume) -> None:
    first, second = resume.experience
    assert (first.title, first.company, first.location) == (
        "Backend Developer",
        "Acme Analytics",
        "Hybrid – Springfield, ON",
    )
    assert first.dates.end == "present"
    assert len(first.bullets) == 2
    assert second.location == "Remote"
    assert len(second.bullets) == 1


def test_bullet_text_is_converted_to_markup(resume) -> None:
    texts = [b.variants[0].text for b in resume.experience[0].bullets]
    assert texts[0] == (
        "Cut report generation time by **35%** by caching PostgreSQL queries "
        "behind a FastAPI service on AWS."
    )
    assert texts[1] == "Built a C#/ASP.NET export tool used by **12** analysts, replacing a manual Q&A spreadsheet."


def test_imported_wordings_are_approved_by_import(resume) -> None:
    variant = resume.experience[0].bullets[0].variants[0]
    assert variant.id == "v1"
    assert variant.approval is not None
    assert variant.approval.by == "import"
    assert variant.approval.at == APPROVED_AT
    assert variant.approval.sha256 == hashlib.sha256(variant.text.encode()).hexdigest()
    assert variant.is_approved


def test_claims_are_derived_from_bullet_text(resume) -> None:
    bullet = resume.experience[0].bullets[0]
    metrics = [c.value for c in bullet.claims if c.kind == "metric"]
    tech = next(c.values for c in bullet.claims if c.kind == "tech")
    scope = next(c.level for c in bullet.claims if c.kind == "scope")
    assert metrics == ["35%"]
    assert tech == ("PostgreSQL", "FastAPI", "AWS")
    assert scope == "built"


def test_every_number_becomes_a_metric_claim(resume) -> None:
    notebook = resume.projects[0]
    values = [[c.value for c in b.claims if c.kind == "metric"] for b in notebook.bullets]
    assert values == [["10,000+"], ["5", "+18%"]]


def test_projects(resume) -> None:
    notebook, trail = resume.projects
    assert notebook.name == "Notebook"
    assert notebook.url == "https://github.example/alex-example/notes"
    assert notebook.tech == ("Python", "FastAPI", "SQLite", "Docker")
    assert notebook.dates.end == "present"
    assert trail.name == "Trail Planner"
    assert trail.url is None
    assert (trail.dates.start, trail.dates.end) == ("2021-09", "2021-12")


def test_skills(resume) -> None:
    labels = [c.label for c in resume.skills]
    assert labels == ["Languages", "Frameworks & APIs", "Databases", "Tools & Cloud"]
    assert resume.skills[0].items == ("Python", "TypeScript", "C#", "SQL")


def test_ids_are_well_formed_and_unique(resume) -> None:
    ids = [e.id for e in (*resume.education, *resume.experience, *resume.projects, *resume.skills)]
    for entry in (*resume.experience, *resume.projects):
        for bullet in entry.bullets:
            ids.append(bullet.id)
            ids.extend(c.id for c in bullet.claims)
    assert all(ID_RE.match(i) for i in ids)
    assert len(ids) == len(set(ids))
    assert resume.experience[0].id == "exp.acme-analytics"
    assert resume.experience[0].bullets[1].id == "b.acme-analytics.2"


def test_import_is_deterministic(sample_tex: str) -> None:
    assert import_resume(sample_tex, approved_at=APPROVED_AT) == import_resume(
        sample_tex, approved_at=APPROVED_AT
    )


def test_unknown_section_fails_instead_of_dropping_content(sample_tex: str) -> None:
    tex = sample_tex.replace(r"\section{Projects}", r"\section{Awards}")
    with pytest.raises(TexImportError, match="Awards"):
        import_resume(tex, approved_at=APPROVED_AT)


def test_malformed_date_fails(sample_tex: str) -> None:
    tex = sample_tex.replace("Jun 2022 -- Present", "Summer 2022")
    with pytest.raises(TexImportError, match="Summer 2022"):
        import_resume(tex, approved_at=APPROVED_AT)


def test_missing_document_body_fails() -> None:
    with pytest.raises(TexImportError):
        import_resume(r"\documentclass{article}", approved_at=APPROVED_AT)


def test_unsupported_markup_in_bullet_fails(sample_tex: str) -> None:
    tex = sample_tex.replace("caching PostgreSQL", r"caching \emph{PostgreSQL}")
    with pytest.raises(TexImportError, match="emph"):
        import_resume(tex, approved_at=APPROVED_AT)
