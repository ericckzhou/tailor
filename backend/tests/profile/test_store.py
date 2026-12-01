from pathlib import Path

import pytest

from app.latex.importer import import_resume
from app.profile.store import ProfileConflict, ProfileStore, profile_version


def _resume(sample_tex: str):
    return import_resume(sample_tex, approved_at="2026-11-30")


def test_missing_profile_loads_as_none(home: Path) -> None:
    store = ProfileStore(home)
    assert store.load() is None
    assert store.load_source() is None


def test_save_and_load_round_trip(home: Path, sample_tex: str) -> None:
    store = ProfileStore(home)
    resume = _resume(sample_tex)
    store.save(resume)
    assert store.load() == resume
    assert store.resume_path.is_file()
    assert not list(store.resume_path.parent.glob("*.tmp"))


def test_yaml_is_human_readable(home: Path, sample_tex: str) -> None:
    store = ProfileStore(home)
    store.save(_resume(sample_tex))
    text = store.resume_path.read_text(encoding="utf-8")
    assert "Cut report generation time by **35%**" in text
    assert "schema_version: 2" in text


def test_source_round_trip(home: Path, sample_tex: str) -> None:
    store = ProfileStore(home)
    store.save_source(sample_tex)
    assert store.load_source() == sample_tex


def test_profile_version_is_stable_and_content_sensitive(sample_tex: str) -> None:
    a = _resume(sample_tex)
    b = _resume(sample_tex)
    assert profile_version(a) == profile_version(b)
    assert len(profile_version(a)) == 16
    changed = a.model_copy(update={"header": a.header.model_copy(update={"name": "Other"})})
    assert profile_version(changed) != profile_version(a)


def test_version_survives_save_load(home: Path, sample_tex: str) -> None:
    store = ProfileStore(home)
    resume = _resume(sample_tex)
    store.save(resume)
    assert profile_version(store.load()) == profile_version(resume)


def test_replace_puts_the_old_source_back_if_the_profile_write_fails(home, sample_tex: str, monkeypatch) -> None:
    store = ProfileStore(home)
    resume = _resume(sample_tex)
    store.replace(resume, sample_tex, expected_version=None)
    with pytest.raises(ProfileConflict):
        store.replace(resume, "new", expected_version=None)

    def broken(_resume) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(store, "save", broken)
    with pytest.raises(OSError):
        store.replace(resume, "new source", expected_version=profile_version(resume))
    assert store.load_source() == sample_tex
