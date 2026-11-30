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
