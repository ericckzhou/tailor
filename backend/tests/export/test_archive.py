import sqlite3
from datetime import date
from pathlib import Path

import pytest

import app.export.archive as archive_module
from app.export.archive import ApplicationArchive, ApplicationNotFound, ApplicationRequest
from app.export.store import SCHEMA_VERSION
from app.latex.compile import CompileError
from app.latex.importer import import_resume
from app.models.resume import Resume
from app.profile.store import _yaml, profile_version

FAKE_PDF = b"%PDF-1.5 fake"


@pytest.fixture
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


def fake_compiler(tex: str) -> bytes:
    return FAKE_PDF


def request(**overrides) -> ApplicationRequest:
    values = {"company": "Acme, Inc.", "role": "Software Engineer", "on": date(2026, 11, 30)}
    values.update(overrides)
    return ApplicationRequest(**values)


def test_create_keeps_the_pdf_as_a_file_and_the_rest_in_the_database(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(job_url="https://jobs.example.com/1"), fake_compiler)

    assert record.id == "2026-11-30_acme-inc_software-engineer"
    assert [p.name for p in (home / "applications").iterdir()] == ["2026-11-30_acme-inc_software-engineer.pdf"]
    assert archive.pdf_file(record.id).read_bytes() == FAKE_PDF

    saved = archive.get(record.id)
    assert saved == record
    assert saved.company == "Acme, Inc."
    assert saved.role == "Software Engineer"
    assert saved.date == "2026-11-30"
    assert saved.job_url == "https://jobs.example.com/1"
    assert saved.pdf_filename == "Alex-Example-Resume-Acme-Inc.pdf"
    assert saved.pdf_title == "Alex Example – Resume"
    assert saved.profile_version == profile_version(resume)
    assert len(saved.pdf_sha256) == 64
    assert saved.pdf_missing is False


def test_database_lives_next_to_the_applications(home: Path, resume: Resume) -> None:
    ApplicationArchive(home).create(resume, request(), fake_compiler)
    with sqlite3.connect(home / "tailor.db") as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        assert conn.execute("SELECT count(*) FROM applications").fetchone()[0] == 1


def test_details_round_trip(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    report = {"coverage": 0.5, "dropped_entries": ["proj.x"]}
    edits = {"rewordings": {"b.1": "Built ünïcode things"}}
    record = archive.create(
        resume, request(), fake_compiler, tailored=True, coverage=0.5, posting="We want C#", report=report, edits=edits
    )
    details = archive.details(record.id)
    assert details.posting == "We want C#"
    assert details.report == report
    assert details.edits == edits


def test_details_without_a_posting(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    details = archive.details(archive.create(resume, request(), fake_compiler).id)
    assert (details.posting, details.report, details.edits) == (None, None, {})


def test_snapshot_yaml_round_trips_to_the_same_resume(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler)
    assert Resume.model_validate(_yaml().load(archive.details(record.id).resume_yml)) == resume


def test_snapshot_tex_carries_pdf_metadata(home: Path, resume: Resume) -> None:
    seen: list[str] = []

    def capture(tex: str) -> bytes:
        seen.append(tex)
        return FAKE_PDF

    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), capture)
    tex = archive.details(record.id).tex
    assert tex == seen[0]
    assert "pdftitle={Alex Example – Resume}" in tex
    assert "pdfauthor={Alex Example}" in tex


def test_same_day_same_role_gets_a_numbered_folder(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    first = archive.create(resume, request(), fake_compiler)
    second = archive.create(resume, request(), fake_compiler)
    third = archive.create(resume, request(), fake_compiler)
    assert (first.id, second.id, third.id) == (
        "2026-11-30_acme-inc_software-engineer",
        "2026-11-30_acme-inc_software-engineer-2",
        "2026-11-30_acme-inc_software-engineer-3",
    )


def test_a_folder_already_on_disk_is_not_reused(home: Path, resume: Resume) -> None:
    (home / "applications" / "2026-11-30_acme-inc_software-engineer").mkdir(parents=True)
    record = ApplicationArchive(home).create(resume, request(), fake_compiler)
    assert record.id == "2026-11-30_acme-inc_software-engineer-2"


def test_compile_failure_leaves_nothing_behind(home: Path, resume: Resume) -> None:
    def broken(tex: str) -> bytes:
        raise CompileError("boom")

    archive = ApplicationArchive(home)
    with pytest.raises(CompileError):
        archive.create(resume, request(), broken)
    applications = home / "applications"
    assert not applications.exists() or list(applications.iterdir()) == []
    assert archive.list() == []


def test_database_failure_leaves_no_folder_behind(home: Path, resume: Resume, monkeypatch) -> None:
    def failing_insert(conn, row) -> None:
        raise sqlite3.OperationalError("disk I/O error")

    archive = ApplicationArchive(home)
    monkeypatch.setattr(archive_module, "insert_row", failing_insert)
    with pytest.raises(sqlite3.OperationalError):
        archive.create(resume, request(), fake_compiler)
    assert list((home / "applications").iterdir()) == []
    assert archive.list() == []


def test_failed_rename_rolls_back_the_row(home: Path, resume: Resume, monkeypatch) -> None:
    def failing_replace(src, dst) -> None:
        raise OSError("disk full")

    archive = ApplicationArchive(home)
    monkeypatch.setattr(archive_module.os, "replace", failing_replace)
    with pytest.raises(OSError):
        archive.create(resume, request(), fake_compiler)
    monkeypatch.undo()
    assert list((home / "applications").iterdir()) == []
    assert archive.list() == []


def test_list_is_newest_first(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    archive.create(resume, request(company="Older", on=date(2026, 11, 1)), fake_compiler)
    archive.create(resume, request(company="Newer", on=date(2026, 11, 29)), fake_compiler)
    assert [r.company for r in archive.list()] == ["Newer", "Older"]


def test_list_ignores_stray_folders(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    archive.create(resume, request(), fake_compiler)
    (home / "applications" / "stray-folder").mkdir()
    (home / "applications" / ".tmp-leftover").mkdir()
    assert len(ApplicationArchive(home).list()) == 1


def test_list_is_empty_before_anything_is_saved(home: Path) -> None:
    assert ApplicationArchive(home).list() == []
    assert not (home / "tailor.db").exists()


def test_missing_pdf_is_flagged_not_hidden(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler)
    archive.pdf_file(record.id).unlink()
    [listed] = archive.list()
    assert listed.id == record.id and listed.pdf_missing is True
    with pytest.raises(ApplicationNotFound):
        archive.pdf_path(record.id)


def test_pdf_lookup(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler)
    path = archive.pdf_path(record.id)
    assert path.name == f"{record.id}.pdf"
    assert path.read_bytes() == FAKE_PDF


@pytest.mark.parametrize("bad_id", ["..", "../profile", "a/b", "a\\b", "", ".hidden", "nope"])
def test_pdf_lookup_rejects_unknown_or_unsafe_ids(home: Path, resume: Resume, bad_id: str) -> None:
    archive = ApplicationArchive(home)
    archive.create(resume, request(), fake_compiler)
    with pytest.raises(ApplicationNotFound):
        archive.pdf_path(bad_id)


@pytest.mark.parametrize(
    "overrides",
    [
        {"company": "   "},
        {"role": ""},
        {"company": "x" * 201},
        {"company": "Acme\nInc"},
        {"job_url": "javascript:alert(1)"},
        {"job_url": "ftp://example.com"},
    ],
)
def test_request_validation(overrides: dict) -> None:
    with pytest.raises(ValueError):
        request(**overrides)


def test_request_strips_whitespace() -> None:
    assert request(company="  Acme  ").company == "Acme"


def test_create_records_coverage_and_starts_as_applied(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler, tailored=True, coverage=0.8125)
    assert record.coverage == 0.8125
    assert record.status == "applied"
    assert archive.get(record.id).coverage == 0.8125
    assert archive.get(record.id).tailored is True


def test_coverage_is_none_without_a_posting(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler)
    assert archive.get(record.id).coverage is None


def test_set_status(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler)
    updated = archive.set_status(record.id, "interviewing")
    assert updated.status == "interviewing"
    assert updated.status_updated is not None
    assert archive.list()[0].status == "interviewing"
    assert archive.get(record.id).pdf_sha256 == record.pdf_sha256  # what was sent is untouched


def test_set_status_on_unknown_application(home: Path) -> None:
    with pytest.raises(ApplicationNotFound):
        ApplicationArchive(home).set_status("2026-01-01_nope_nope", "offer")


def test_remove_moves_the_pdf_folder_to_trash_and_keeps_the_row(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    keep = archive.create(resume, request(role="Keep"), fake_compiler)
    gone = archive.create(resume, request(), fake_compiler)
    archive.remove(gone.id)
    assert [r.id for r in archive.list()] == [keep.id]
    trashed = list((home / "applications" / ".trash").iterdir())
    assert len(trashed) == 1 and trashed[0].name.startswith(gone.id)
    assert trashed[0].suffix == ".pdf" and trashed[0].read_bytes() == FAKE_PDF
    with pytest.raises(ApplicationNotFound):
        archive.get(gone.id)
    with sqlite3.connect(home / "tailor.db") as conn:
        assert conn.execute("SELECT count(*) FROM applications WHERE removed_at IS NOT NULL").fetchone()[0] == 1


def test_removing_twice_keeps_both_copies_in_trash(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    first = archive.create(resume, request(), fake_compiler)
    archive.remove(first.id)
    second = archive.create(resume, request(), fake_compiler)
    assert second.id == first.id  # the name is free again
    archive.remove(second.id)
    assert len(list((home / "applications" / ".trash").iterdir())) == 2


def test_remove_works_when_the_pdf_folder_is_gone(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler)
    archive.pdf_file(record.id).unlink()
    archive.remove(record.id)
    assert archive.list() == []


@pytest.mark.parametrize("bad_id", ["2026-01-01_nope_nope", "../profile", ".trash", ""])
def test_remove_rejects_unknown_or_unsafe_ids(home: Path, resume: Resume, bad_id: str) -> None:
    archive = ApplicationArchive(home)
    archive.create(resume, request(), fake_compiler)
    with pytest.raises(ApplicationNotFound):
        archive.remove(bad_id)
    assert len(archive.list()) == 1


def test_restore_brings_back_the_row_and_the_pdf(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler)
    archive.set_status(record.id, "interviewing")
    archive.remove(record.id)
    restored = archive.restore(record.id)
    assert restored.id == record.id
    assert restored.status == "interviewing"
    assert archive.pdf_path(record.id).read_bytes() == FAKE_PDF
    assert list((home / "applications" / ".trash").iterdir()) == []


def test_restore_takes_a_new_id_when_the_old_one_is_in_use(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    first = archive.create(resume, request(), fake_compiler)
    archive.remove(first.id)
    second = archive.create(resume, request(), fake_compiler)
    restored = archive.restore(first.id)
    assert second.id == first.id
    assert restored.id == f"{first.id}-2"
    assert {r.id for r in archive.list()} == {first.id, restored.id}
    assert archive.pdf_path(restored.id).read_bytes() == FAKE_PDF


def test_restore_unknown_application(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler)
    with pytest.raises(ApplicationNotFound):
        archive.restore(record.id)  # never removed


def test_create_records_pay(home: Path, resume: Resume) -> None:
    from app.tailor.compensation import Compensation

    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler, pay=Compensation(40, 45, "CAD", "hour"))
    saved = archive.get(record.id)
    assert (saved.salary_min, saved.salary_max, saved.salary_currency, saved.salary_period) == (40, 45, "CAD", "hour")


def test_version_1_database_gains_pay_columns(home: Path, resume: Resume) -> None:
    from app.export.store import _SCHEMA

    with sqlite3.connect(home / "tailor.db") as conn:
        for statement in filter(str.strip, _SCHEMA.split(";")):
            conn.execute(statement)
        conn.execute(
            "INSERT INTO applications (id, date, company, role, created_at, profile_version, pdf_filename,"
            " pdf_title, pdf_sha256) VALUES ('2026-11-01_old_swe', '2026-11-01', 'Old', 'SWE', 'x', 'v',"
            " 'A-Resume.pdf', 't', 's')"
        )
        conn.execute("PRAGMA user_version = 1")
    conn.close()

    archive = ApplicationArchive(home)
    [old] = archive.list()
    assert old.salary_max is None
    archive.create(resume, request(), fake_compiler)
    assert len(archive.list()) == 2
    with sqlite3.connect(home / "tailor.db") as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
    conn.close()
