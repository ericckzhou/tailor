"""Schema 2: custom sections, education details, dates as written, optional locations.

Covers the model rules, the schema 1 upgrade and its backup, rendering, and
that tailoring never sees custom-section lines.
"""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.latex.compile import compile_tex
from app.latex.importer import import_resume
from app.latex.render import render_resume
from app.lexicon import default_lexicon
from app.models.experience import experience_months, undated
from app.models.resume import CustomEntry, CustomSection, DateRange, Resume
from app.profile.entries import EntryError, EntryNotFound
from app.profile.sections import (
    CustomEntryInput,
    EducationInput,
    add_custom_section,
    add_education,
    remove_custom_section,
    remove_education,
    set_custom_section,
    set_section_order,
    update_education,
)
from app.profile.store import ProfileStore, profile_version
from app.tailor.plan import tailor

APPROVED = "2026-11-30"


@pytest.fixture
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at=APPROVED)


def _with_awards(resume: Resume) -> Resume:
    resume, section_id = add_custom_section(resume, "Awards & Honours")
    return set_custom_section(
        resume,
        section_id,
        title="Awards & Honours",
        entries=[
            CustomEntryInput(heading="Dean's List", dates_text="Fall 2021", lines=("Top 5% of the faculty",)),
            CustomEntryInput(heading="Hackathon winner", subheading="HackTheNorth", location="Waterloo, ON"),
            CustomEntryInput(lines=("Kubernetes certified, 2023 -- uses kubectl daily",)),
        ],
    )


# -- model --------------------------------------------------------------------
def test_imported_resume_is_schema_2_with_nothing_new(resume: Resume) -> None:
    assert resume.schema_version == 2
    assert resume.custom == ()
    assert all(e.dates_text is None and e.dates is not None for e in (*resume.experience, *resume.projects))


def test_schema_1_data_upgrades(resume: Resume) -> None:
    data = resume.model_dump(mode="json")
    for key in ("custom",):
        data.pop(key)
    data["schema_version"] = 1
    assert Resume.model_validate(data) == resume


def test_custom_section_must_be_in_the_order(resume: Resume) -> None:
    section = CustomSection(id="sec.awards", title="Awards", entries=(CustomEntry(id="item.a", heading="A"),))
    with pytest.raises(ValidationError, match="missing from section_order"):
        resume.model_copy(update={"custom": (section,)}).model_validate(
            {**resume.model_dump(), "custom": [section.model_dump()]}
        )
    with pytest.raises(ValidationError, match="do not exist"):
        Resume.model_validate({**resume.model_dump(), "section_order": [*resume.section_order, "custom:sec.nope"]})


def test_custom_entry_needs_heading_or_lines() -> None:
    with pytest.raises(ValidationError, match="neither a heading nor any lines"):
        CustomEntry(id="item.empty")


def test_custom_ids_must_be_unique(resume: Resume) -> None:
    resume = _with_awards(resume)
    data = resume.model_dump()
    data["custom"][0]["entries"][1]["id"] = data["custom"][0]["entries"][0]["id"]
    with pytest.raises(ValidationError, match="duplicate id"):
        Resume.model_validate(data)


def test_custom_lines_are_not_bullets(resume: Resume) -> None:
    before = resume.all_bullets()
    assert _with_awards(resume).all_bullets() == before


# -- migration ------------------------------------------------------------------
def test_schema_1_file_is_backed_up_once_when_first_saved(home: Path, resume: Resume) -> None:
    store = ProfileStore(home)
    store.save(resume)
    v1_text = store.resume_path.read_text(encoding="utf-8").replace("schema_version: 2", "schema_version: 1")
    store.resume_path.write_text(v1_text, encoding="utf-8")

    loaded = store.load()
    assert loaded == resume  # read as schema 2, nothing rewritten yet
    assert store.resume_path.read_text(encoding="utf-8") == v1_text
    backup = store.resume_path.with_name("resume.v1.yml.bak")
    assert not backup.exists()

    store.save(loaded)
    assert backup.read_text(encoding="utf-8") == v1_text
    assert "schema_version: 2" in store.resume_path.read_text(encoding="utf-8")

    store.save(_with_awards(loaded))
    assert backup.read_text(encoding="utf-8") == v1_text  # never overwritten


# -- rendering ------------------------------------------------------------------
def test_jake_import_still_renders_byte_identical(sample_tex: str, resume: Resume) -> None:
    assert render_resume(import_resume(render_resume(resume), approved_at=APPROVED)) == render_resume(resume)


def test_dates_text_is_printed_as_written(resume: Resume) -> None:
    job = resume.experience[0].model_copy(update={"dates": None, "dates_text": "Summer 2023"})
    tex = render_resume(resume.model_copy(update={"experience": (job, *resume.experience[1:])}))
    assert "{Summer 2023}" in tex


def test_dates_text_wins_over_month_dates(resume: Resume) -> None:
    job = resume.experience[0].model_copy(update={"dates_text": "2021 -- now"})
    tex = render_resume(resume.model_copy(update={"experience": (job, *resume.experience[1:])}))
    assert "{2021 -- now}" in tex


def test_missing_dates_and_locations_render_empty(resume: Resume) -> None:
    job = resume.experience[0].model_copy(update={"dates": None, "location": None})
    header = resume.header.model_copy(update={"location": None})
    tex = render_resume(resume.model_copy(update={"experience": (job, *resume.experience[1:]), "header": header}))
    assert f"{{{job.title}}}{{}}" in tex
    assert f"{{{job.company}}}{{}}" in tex
    heading = tex[tex.index("%----------HEADING") : tex.index("\\end{center}")]
    assert resume.header.location not in heading and "\\small $|$" not in heading


def test_education_details_render_as_items(resume: Resume) -> None:
    school = resume.education[0].model_copy(update={"details": ("GPA: 3.9/4.0", "Coursework: Algorithms & OS")})
    tex = render_resume(resume.model_copy(update={"education": (school, *resume.education[1:])}))
    assert "\\resumeItem{GPA: 3.9/4.0}" in tex
    assert "\\resumeItem{Coursework: Algorithms \\& OS}" in tex


def test_custom_section_renders_in_jakes_layout(resume: Resume) -> None:
    tex = render_resume(_with_awards(resume))
    assert "\\section{Awards \\& Honours}" in tex
    assert "\\resumeProjectHeading\n    {\\textbf{Dean's List}}{Fall 2021}" in tex
    assert "\\resumeSubheading\n    {Hackathon winner}{}\n    {HackTheNorth}{Waterloo, ON}" in tex
    assert "  \\item\n    \\resumeItemListStart\n      \\resumeItem{Kubernetes certified" in tex
    assert tex.index("\\section{Awards") > tex.index("\\section{Technical Skills}")


def test_section_order_moves_custom_sections(resume: Resume) -> None:
    resume = _with_awards(resume)
    ref = resume.section_order[-1]
    reordered = set_section_order(resume, [ref, "education", "experience", "projects", "skills"])
    tex = render_resume(reordered)
    assert tex.index("\\section{Awards") < tex.index("\\section{Education}")


def test_empty_custom_section_is_not_rendered(resume: Resume) -> None:
    resume, _ = add_custom_section(resume, "Publications")
    assert "Publications" not in render_resume(resume)


@pytest.mark.requires_tex
def test_schema_2_resume_compiles(resume: Resume) -> None:
    school = resume.education[0].model_copy(update={"details": ("GPA: 3.9",), "location": None})
    job = resume.experience[0].model_copy(update={"dates": None, "dates_text": "Summer 2023"})
    full = _with_awards(resume.model_copy(update={"education": (school,), "experience": (job,)}))
    assert compile_tex(render_resume(full)).startswith(b"%PDF")


# -- years of experience ----------------------------------------------------------
def test_undated_jobs_are_not_counted_but_are_reported(resume: Resume) -> None:
    dated = resume.experience[0]
    loose = dated.model_copy(update={"id": "exp.other", "dates": None, "dates_text": "2019", "bullets": ()})
    today = date(2026, 12, 1)
    assert experience_months([dated, loose], today) == experience_months([dated], today)
    assert undated([dated, loose]) == 1


# -- tailoring ignores custom sections ----------------------------------------------
def test_tailoring_never_uses_custom_lines(resume: Resume) -> None:
    posting = "Kubernetes kubectl engineer.\nRequirements: Kubernetes, kubectl"
    with_awards = _with_awards(resume)
    plain_report = tailor(resume, posting, default_lexicon()).report
    award_result = tailor(with_awards, posting, default_lexicon())
    assert award_result.report.matched == plain_report.matched
    assert award_result.resume.custom == with_awards.custom  # carried through unchanged


# -- editing ----------------------------------------------------------------------
def test_set_custom_section_keeps_ids_and_order(resume: Resume) -> None:
    resume = _with_awards(resume)
    section = resume.custom[0]
    first, second, third = section.entries
    swapped = set_custom_section(
        resume, section.id, title="Awards",
        entries=[CustomEntryInput(id=third.id, lines=third.lines), CustomEntryInput(id=first.id, heading="Dean's List")],
    )
    entries = swapped.custom[0].entries
    assert [e.id for e in entries] == [third.id, first.id]
    assert swapped.custom[0].title == "Awards"
    assert second.id not in {e.id for e in entries}


def test_set_custom_section_rejects_foreign_or_empty_entries(resume: Resume) -> None:
    resume = _with_awards(resume)
    section_id = resume.custom[0].id
    with pytest.raises(EntryNotFound):
        set_custom_section(resume, section_id, title="A", entries=[CustomEntryInput(id="exp.nope", heading="x")])
    with pytest.raises(EntryError, match="heading or at least one line"):
        set_custom_section(resume, section_id, title="A", entries=[CustomEntryInput(subheading="only this")])


def test_remove_custom_section_drops_it_from_the_order(resume: Resume) -> None:
    resume = _with_awards(resume)
    removed = remove_custom_section(resume, resume.custom[0].id)
    assert removed.custom == () and not any(r.startswith("custom:") for r in removed.section_order)


def test_section_order_must_be_a_permutation(resume: Resume) -> None:
    with pytest.raises(EntryError):
        set_section_order(resume, ["education", "experience"])
    with pytest.raises(EntryError):
        set_section_order(resume, ["education", "education", "projects", "skills"])


def test_education_add_update_remove(resume: Resume) -> None:
    added, edu_id = add_education(
        resume, EducationInput(school="Night School", degree="Certificate", dates_text="2019", details=("Honours",))
    )
    entry = next(e for e in added.education if e.id == edu_id)
    assert entry.location is None and entry.dates is None and entry.details == ("Honours",)
    assert added.education[-1].id == edu_id  # undated goes last

    updated = update_education(
        added, edu_id, EducationInput(school="Night School", degree="Diploma",
                                      dates=DateRange(start="2019-01", end="2019-06")),
    )
    assert next(e for e in updated.education if e.id == edu_id).degree == "Diploma"
    assert [e.id for e in updated.education] == [e.id for e in added.education]  # edits keep their place
    assert all(e.id != edu_id for e in remove_education(updated, edu_id).education)


def test_profile_version_changes_with_custom_sections(resume: Resume) -> None:
    assert profile_version(_with_awards(resume)) != profile_version(resume)
