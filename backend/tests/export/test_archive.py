import json
from datetime import date
from pathlib import Path

import pytest

from app.export.archive import ApplicationArchive, ApplicationNotFound, ApplicationRequest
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


def test_create_writes_snapshot(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(job_url="https://jobs.example.com/1"), fake_compiler)

    folder = home / "applications" / "2026-11-30_acme-inc_software-engineer"
    assert record.id == folder.name
    assert sorted(p.name for p in folder.iterdir()) == [
        "Alex-Example-Resume.pdf",
        "application.json",
        "resume.tex",
        "resume.yml",
    ]
    assert (folder / "Alex-Example-Resume.pdf").read_bytes() == FAKE_PDF

    meta = json.loads((folder / "application.json").read_text(encoding="utf-8"))
    assert meta["company"] == "Acme, Inc."
    assert meta["role"] == "Software Engineer"
    assert meta["date"] == "2026-11-30"
    assert meta["job_url"] == "https://jobs.example.com/1"
    assert meta["pdf_filename"] == "Alex-Example-Resume.pdf"
    assert meta["pdf_title"] == "Alex Example – Resume"
    assert meta["profile_version"] == profile_version(resume)
    assert len(meta["pdf_sha256"]) == 64


def test_snapshot_yaml_round_trips_to_the_same_resume(home: Path, resume: Resume) -> None:
    record = ApplicationArchive(home).create(resume, request(), fake_compiler)
    snapshot = home / "applications" / record.id / "resume.yml"
    assert Resume.model_validate(_yaml().load(snapshot.read_text(encoding="utf-8"))) == resume


def test_snapshot_tex_carries_pdf_metadata(home: Path, resume: Resume) -> None:
    seen: list[str] = []

    def capture(tex: str) -> bytes:
        seen.append(tex)
        return FAKE_PDF

    record = ApplicationArchive(home).create(resume, request(), capture)
    tex = (home / "applications" / record.id / "resume.tex").read_text(encoding="utf-8")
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


def test_compile_failure_leaves_nothing_behind(home: Path, resume: Resume) -> None:
    def broken(tex: str) -> bytes:
        raise CompileError("boom")

    archive = ApplicationArchive(home)
    with pytest.raises(CompileError):
        archive.create(resume, request(), broken)
    applications = home / "applications"
    assert not applications.exists() or list(applications.iterdir()) == []
    assert archive.list() == []


def test_list_is_newest_first(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    archive.create(resume, request(company="Older", on=date(2026, 11, 1)), fake_compiler)
    archive.create(resume, request(company="Newer", on=date(2026, 11, 29)), fake_compiler)
    assert [r.company for r in archive.list()] == ["Newer", "Older"]


def test_list_skips_folders_without_valid_metadata(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    archive.create(resume, request(), fake_compiler)
    (home / "applications" / "stray-folder").mkdir()
    (home / "applications" / ".tmp-leftover").mkdir()
    assert len(archive.list()) == 1


def test_pdf_lookup(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler)
    path = archive.pdf_path(record.id)
    assert path.name == "Alex-Example-Resume.pdf"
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
    meta = json.loads((home / "applications" / record.id / "application.json").read_text(encoding="utf-8"))
    assert "status" not in meta  # the status is tracking, not part of what was sent


def test_older_records_take_coverage_from_their_tailoring_report(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    report = json.dumps({"coverage": 0.42}).encode("utf-8")
    record = archive.create(resume, request(), fake_compiler, tailored=True, attachments={"tailoring.json": report})
    assert archive.get(record.id).coverage == 0.42


def test_coverage_is_none_without_a_posting(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler)
    assert archive.get(record.id).coverage is None


def test_unreadable_tailoring_report_leaves_coverage_unknown(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler, attachments={"tailoring.json": b"not json"})
    assert archive.get(record.id).coverage is None


def test_set_status(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler)
    updated = archive.set_status(record.id, "interviewing")
    assert updated.status == "interviewing"
    assert updated.status_updated is not None
    assert archive.list()[0].status == "interviewing"
    sha = record.pdf_sha256
    assert archive.get(record.id).pdf_sha256 == sha  # the archived record itself is untouched


def test_set_status_on_unknown_application(home: Path) -> None:
    with pytest.raises(ApplicationNotFound):
        ApplicationArchive(home).set_status("2026-01-01_nope_nope", "offer")


def test_corrupt_status_file_falls_back_to_applied(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    record = archive.create(resume, request(), fake_compiler)
    (home / "applications" / record.id / "status.json").write_text('{"status": "hired?"}', encoding="utf-8")
    assert archive.get(record.id).status == "applied"


def test_remove_moves_the_folder_to_trash(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    keep = archive.create(resume, request(role="Keep"), fake_compiler)
    gone = archive.create(resume, request(), fake_compiler)
    archive.remove(gone.id)
    assert [r.id for r in archive.list()] == [keep.id]
    trashed = list((home / "applications" / ".trash").iterdir())
    assert len(trashed) == 1 and trashed[0].name.startswith(gone.id)
    assert (trashed[0] / "Alex-Example-Resume.pdf").read_bytes() == FAKE_PDF
    with pytest.raises(ApplicationNotFound):
        archive.get(gone.id)


def test_removing_twice_keeps_both_copies_in_trash(home: Path, resume: Resume) -> None:
    archive = ApplicationArchive(home)
    first = archive.create(resume, request(), fake_compiler)
    archive.remove(first.id)
    second = archive.create(resume, request(), fake_compiler)
    assert second.id == first.id  # the name is free again
    archive.remove(second.id)
    assert len(list((home / "applications" / ".trash").iterdir())) == 2


@pytest.mark.parametrize("bad_id", ["2026-01-01_nope_nope", "../profile", ".trash", ""])
def test_remove_rejects_unknown_or_unsafe_ids(home: Path, resume: Resume, bad_id: str) -> None:
    archive = ApplicationArchive(home)
    archive.create(resume, request(), fake_compiler)
    with pytest.raises(ApplicationNotFound):
        archive.remove(bad_id)
    assert len(archive.list()) == 1
