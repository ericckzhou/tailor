"""Importing applications archived as folders of files (before tailor.db)."""

import json
from pathlib import Path

from app.export.archive import ApplicationArchive
from app.export.legacy import import_folders

FAKE_PDF = b"%PDF-1.5 fake"
PDF = "Alex-Example-Resume.pdf"


def make_folder(root: Path, name: str, *, meta: dict | str | None = None, files: dict[str, str] | None = None) -> Path:
    folder = root / name
    folder.mkdir(parents=True)
    (folder / PDF).write_bytes(FAKE_PDF)
    if meta is None:
        meta = {
            "company": "Acme",
            "role": "Developer",
            "date": name[:10],
            "job_url": None,
            "created_at": f"{name[:10]}T12:00:00+00:00",
            "profile_version": "abc123",
            "pdf_filename": PDF,
            "pdf_title": "Alex Example – Resume",
            "pdf_sha256": "0" * 64,
            "pages": 1,
            "tailored": True,
        }
    (folder / "application.json").write_text(meta if isinstance(meta, str) else json.dumps(meta), encoding="utf-8")
    for filename, text in (files or {}).items():
        (folder / filename).write_text(text, encoding="utf-8")
    return folder


def test_folders_become_rows_and_only_the_pdf_stays(home: Path) -> None:
    root = home / "applications"
    report = {"coverage": 0.75, "dropped_entries": ["proj.x"], "edits": {"rewordings": {"b.1": "New"}}}
    make_folder(
        root,
        "2026-11-30_acme_developer",
        files={
            "posting.txt": "We want C#",
            "tailoring.json": json.dumps(report),
            "resume.tex": "\\documentclass{article}",
            "resume.yml": "header: {}\n",
            "status.json": json.dumps({"status": "interviewing", "updated_at": "2026-12-01T00:00:00+00:00"}),
        },
    )

    archive = ApplicationArchive(home)  # imports on start

    [record] = archive.list()
    assert record.id == "2026-11-30_acme_developer"
    assert record.coverage == 0.75  # taken from the report for records that predate the score
    assert (record.status, record.status_updated) == ("interviewing", "2026-12-01T00:00:00+00:00")
    assert record.pdf_missing is False
    assert record.document_evidence == "historical"
    details = archive.details(record.id)
    assert details.posting == "We want C#"
    assert details.report == {"coverage": 0.75, "dropped_entries": ["proj.x"]}
    assert details.edits == {"rewordings": {"b.1": "New"}}
    assert details.tex == "\\documentclass{article}"
    assert details.resume_yml == "header: {}\n"

    assert [p.name for p in root.iterdir()] == [f"{record.id}.pdf"]  # out of its folder, renamed
    backup = home / "applications.imported" / record.id
    assert sorted(p.name for p in backup.iterdir()) == [
        "application.json", "posting.txt", "resume.tex", "resume.yml", "status.json", "tailoring.json",
    ]  # fmt: skip


def test_older_separate_edit_files_fold_into_edits(home: Path) -> None:
    make_folder(
        home / "applications",
        "2026-11-30_acme_developer",
        files={
            "rewordings.json": json.dumps({"b.1": "New"}),
            "skills.json": json.dumps({"skill.x": ["C#"]}),
            "terms.json": json.dumps({"b.1": ["TDD"]}),
        },
    )
    archive = ApplicationArchive(home)
    assert archive.details("2026-11-30_acme_developer").edits == {
        "rewordings": {"b.1": "New"},
        "skills": {"skill.x": ["C#"]},
        "terms": {"b.1": ["TDD"]},
    }


def test_trashed_folders_become_removed_rows_that_can_be_restored(home: Path) -> None:
    root = home / "applications"
    make_folder(root / ".trash", "2026-11-30_acme_developer_20261201T101500Z")
    archive = ApplicationArchive(home)
    assert archive.list() == []
    restored = archive.restore("2026-11-30_acme_developer")
    assert restored.id == "2026-11-30_acme_developer"
    assert archive.pdf_path(restored.id).read_bytes() == FAKE_PDF
    assert (home / "applications.imported" / ".trash" / "2026-11-30_acme_developer_20261201T101500Z").is_dir()
    assert list((root / ".trash").iterdir()) == []


def test_broken_folders_are_left_alone(home: Path) -> None:
    root = home / "applications"
    broken = make_folder(root, "2026-11-30_broken_json", meta="{not json")
    invalid = make_folder(root, "2026-11-30_missing_fields", meta={"company": "Acme"})
    make_folder(root, "2026-11-30_acme_developer", files={"tailoring.json": "not json", "status.json": "[]"})

    archive = ApplicationArchive(home)

    [record] = archive.list()
    assert record.id == "2026-11-30_acme_developer"
    assert record.status == "applied"
    assert archive.details(record.id).report is None
    assert (broken / "application.json").exists() and (invalid / "application.json").exists()


def test_import_runs_once(home: Path) -> None:
    make_folder(home / "applications", "2026-11-30_acme_developer")
    archive = ApplicationArchive(home)
    assert import_folders(archive) == 0
    assert len(ApplicationArchive(home).list()) == 1


def test_an_import_interrupted_before_the_backup_is_not_doubled(home: Path, monkeypatch) -> None:
    import app.export.legacy as legacy

    folder = make_folder(home / "applications", "2026-11-30_acme_developer")

    def no_backup(*args, **kwargs) -> None:
        raise OSError("locked")

    monkeypatch.setattr(legacy, "_back_up", no_backup)
    ApplicationArchive(home)
    assert (folder / "application.json").exists()  # files left in place
    monkeypatch.undo()

    archive = ApplicationArchive(home)
    assert len(archive.list()) == 1
    assert not (folder / "application.json").exists()


def test_new_exports_never_reuse_an_imported_id(home: Path, sample_tex: str) -> None:
    from datetime import date

    from app.export.archive import ApplicationRequest
    from app.latex.importer import import_resume

    make_folder(home / "applications", "2026-11-30_acme_developer")
    archive = ApplicationArchive(home)
    resume = import_resume(sample_tex, approved_at="2026-11-30")
    request = ApplicationRequest(company="Acme", role="Developer", on=date(2026, 11, 30))
    record = archive.create(resume, request, lambda tex: FAKE_PDF)
    assert record.id == "2026-11-30_acme_developer-2"


def test_folders_from_the_first_database_layout_are_flattened(home: Path) -> None:
    """Rows saved while each PDF still had its own folder (no application.json, only the PDF)."""
    from app.export.legacy import flatten_folders

    root = home / "applications"
    archive = ApplicationArchive(home)
    make_folder(root, "2026-11-30_acme_developer")
    (root / "2026-11-30_acme_developer" / "application.json").unlink()
    kept = make_folder(root, "2026-11-29_other_role")  # still holds more than the PDF: left alone
    assert flatten_folders(archive) == 1
    assert (root / "2026-11-30_acme_developer.pdf").read_bytes() == FAKE_PDF
    assert not (root / "2026-11-30_acme_developer").exists()
    assert (kept / PDF).exists()


def test_trashed_pdf_folders_are_flattened_and_still_restore(home: Path, sample_tex: str) -> None:
    from datetime import date

    from app.export.archive import ApplicationRequest
    from app.export.legacy import flatten_folders
    from app.latex.importer import import_resume

    archive = ApplicationArchive(home)
    resume = import_resume(sample_tex, approved_at="2026-11-30")
    record = archive.create(resume, ApplicationRequest(company="Acme", role="Dev", on=date(2026, 11, 30)), lambda t: FAKE_PDF)
    archive.remove(record.id)
    # put the trashed PDF back in the older one-folder-per-application layout
    [trashed] = (home / "applications" / ".trash").iterdir()
    folder = trashed.with_suffix("")
    folder.mkdir()
    trashed.rename(folder / PDF)
    import sqlite3

    with sqlite3.connect(home / "tailor.db") as conn:
        conn.execute("UPDATE applications SET trash_name = ?", (folder.name,))
    assert flatten_folders(archive) == 1
    assert archive.restore(record.id).pdf_missing is False
