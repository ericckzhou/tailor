"""Layouts that differ from the sample but must still import and reproduce."""

import re

import pytest

from app.latex.importer import TexImportError, import_resume
from app.latex.normalize import normalize_tex
from app.latex.render import RenderError, render_resume

APPROVED_AT = "2026-11-30"


def _section(tex: str, title: str) -> str:
    match = re.search(r"%-+" + re.escape(title.upper()) + r"-+\n\\section\{" + re.escape(title) + r"\}.*?(?=\n%-|\n\\end\{document\})", tex, re.S)
    assert match, title
    return match.group(0)


def _roundtrip(tex: str):
    resume = import_resume(tex, approved_at=APPROVED_AT)
    assert normalize_tex(render_resume(resume)) == normalize_tex(tex)
    assert import_resume(render_resume(resume), approved_at=APPROVED_AT) == resume
    return resume


def test_experience_before_education_is_preserved(sample_tex: str) -> None:
    education, experience = _section(sample_tex, "Education"), _section(sample_tex, "Experience")
    swapped = sample_tex.replace(education, "@@EDU@@").replace(experience, education).replace("@@EDU@@", experience)
    resume = _roundtrip(swapped)
    assert resume.section_order == ("experience", "education", "projects", "skills")


def test_missing_section_is_not_rendered(sample_tex: str) -> None:
    resume = _roundtrip(sample_tex.replace(_section(sample_tex, "Projects"), ""))
    assert resume.projects == ()
    assert "projects" not in resume.section_order


def test_section_title_alias_is_kept(sample_tex: str) -> None:
    resume = _roundtrip(sample_tex.replace(r"\section{Experience}", r"\section{Work Experience}"))
    assert resume.sections.experience == "Work Experience"


def test_duplicate_section_fails(sample_tex: str) -> None:
    skills = _section(sample_tex, "Technical Skills")
    with pytest.raises(TexImportError, match="more than once"):
        import_resume(sample_tex.replace(skills, skills + "\n" + skills), approved_at=APPROVED_AT)


def test_header_without_phone_round_trips(sample_tex: str) -> None:
    resume = _roundtrip(sample_tex.replace(" (555)-010-0199 $|$", ""))
    assert resume.header.phone is None


def test_mismatched_email_text_fails(sample_tex: str) -> None:
    tex = sample_tex.replace(r"\underline{alex@example.com}", r"\underline{another@example.org}")
    with pytest.raises(TexImportError, match="email"):
        import_resume(tex, approved_at=APPROVED_AT)


def test_url_with_escaped_percent_round_trips(sample_tex: str) -> None:
    tex = sample_tex.replace("https://github.example/alex-example/notes", r"https://example.com/a\%20b")
    resume = _roundtrip(tex)
    assert resume.projects[0].url == "https://example.com/a%20b"


def test_unsafe_url_is_rejected_at_render(sample_tex: str) -> None:
    resume = import_resume(sample_tex, approved_at=APPROVED_AT)
    bad = resume.projects[0].model_copy(update={"url": "https://x}\\input{/etc/passwd"})
    with pytest.raises(RenderError):
        render_resume(resume.model_copy(update={"projects": (bad, *resume.projects[1:])}))


def test_user_text_cannot_inject_latex(sample_tex: str) -> None:
    resume = import_resume(sample_tex, approved_at=APPROVED_AT)
    header = resume.header.model_copy(update={"name": r"\input{/etc/passwd}"})
    out = render_resume(resume.model_copy(update={"header": header}))
    assert r"\input{/etc/passwd}" not in out
    assert r"\textbackslash{}input\{/etc/passwd\}" in out


def test_bullets_under_education_fail(sample_tex: str) -> None:
    tex = sample_tex.replace(
        "\\par\\vspace{5pt}\n",
        "\\par\\vspace{5pt}\n\\resumeItemListStart\\resumeItem{GPA 4.0}\\resumeItemListEnd\n",
    )
    with pytest.raises(TexImportError, match="education"):
        import_resume(tex, approved_at=APPROVED_AT)


def test_project_without_tech_round_trips(sample_tex: str) -> None:
    resume = _roundtrip(sample_tex.replace(r" $|$ \emph{TypeScript, React, Express.js, MongoDB}", ""))
    assert resume.projects[1].tech == ()


def test_entry_slug_collisions_get_unique_ids(sample_tex: str) -> None:
    resume = _roundtrip(sample_tex.replace("{Trail Planner}", "{Acme Analytics}"))
    assert resume.projects[1].id == "proj.acme-analytics-2"
    assert resume.projects[1].bullets[0].id == "b.acme-analytics-2.1"


def test_reversed_date_range_fails(sample_tex: str) -> None:
    with pytest.raises(TexImportError, match="invalid date range"):
        import_resume(sample_tex.replace("Sep 2021 -- Dec 2021", "Sep 2021 -- Dec 2020"), approved_at=APPROVED_AT)


def test_trailing_content_in_section_fails(sample_tex: str) -> None:
    tex = sample_tex.replace("\\resumeSubHeadingListEnd\n\n%-----------PROJECTS", "\\resumeSubHeadingListEnd\nstray text\n%-----------PROJECTS")
    with pytest.raises(TexImportError, match="stray text"):
        import_resume(tex, approved_at=APPROVED_AT)
