"""On-disk profile storage under TAILOR_HOME.

Layout::

    <home>/profile/resume.yml            canonical, human-editable profile
    <home>/profile/source/original.tex   the imported LaTeX, kept verbatim

Writes are atomic (temp file + rename), so a crash never leaves a
half-written profile behind.
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import tempfile
import threading
from collections.abc import Callable
from pathlib import Path

from ruamel.yaml import YAML

from app.models.resume import SCHEMA_VERSION, Resume

__all__ = ["ProfileConflict", "ProfileCorruptError", "ProfileMissing", "ProfileStore", "profile_version"]


class ProfileCorruptError(RuntimeError):
    """The stored profile exists but cannot be read as a valid resume."""


class ProfileMissing(LookupError):
    """No profile has been imported yet."""


class ProfileConflict(RuntimeError):
    """The profile changed since the caller last read it."""


def profile_version(resume: Resume) -> str:
    """Short content hash; changes whenever any profile field changes."""
    canonical = json.dumps(resume.model_dump(mode="json"), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def _yaml() -> YAML:
    yaml = YAML(typ="safe", pure=True)
    yaml.default_flow_style = False
    yaml.allow_unicode = True
    yaml.sort_base_mapping_type_on_output = False
    yaml.width = 4096  # never wrap bullet text
    return yaml


def _atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_name, path)
    except BaseException:
        Path(tmp_name).unlink(missing_ok=True)
        raise


class ProfileStore:
    def __init__(self, home: Path) -> None:
        self.home = Path(home)
        self.resume_path = self.home / "profile" / "resume.yml"
        self.source_path = self.home / "profile" / "source" / "original.tex"
        self._lock = threading.RLock()

    def exists(self) -> bool:
        return self.resume_path.is_file()

    def load(self) -> Resume | None:
        if not self.resume_path.is_file():
            return None
        try:
            data = _yaml().load(self.resume_path.read_text(encoding="utf-8"))
            return Resume.model_validate(data)
        except Exception as exc:  # surfaced to the user; never silently replaced
            raise ProfileCorruptError(f"{self.resume_path} is not a valid profile: {exc}") from exc

    def save(self, resume: Resume) -> None:
        buffer = io.StringIO()
        _yaml().dump(resume.model_dump(mode="json"), buffer)
        with self._lock:
            self._backup_older_schema()
            _atomic_write(self.resume_path, buffer.getvalue().encode("utf-8"))

    def _backup_older_schema(self) -> None:
        """Before an older-schema profile is first overwritten, keep a copy of it."""
        if not self.resume_path.is_file():
            return
        raw = self.resume_path.read_bytes()
        try:
            version = (_yaml().load(raw.decode("utf-8")) or {}).get("schema_version")
        except Exception:  # unreadable: load() reports it; nothing to back up here
            return
        if isinstance(version, int) and version < SCHEMA_VERSION:
            backup = self.resume_path.with_name(f"resume.v{version}.yml.bak")
            if not backup.exists():
                _atomic_write(backup, raw)

    def load_source(self) -> str | None:
        if not self.source_path.is_file():
            return None
        return self.source_path.read_bytes().decode("utf-8")

    def save_source(self, tex: str) -> None:
        with self._lock:
            _atomic_write(self.source_path, tex.encode("utf-8"))

    def replace(self, resume: Resume, source: str, *, expected_version: str | None) -> None:
        """Save a new profile and its source together.

        ``expected_version`` is the version of the profile being replaced, or
        None when there must still be no profile. If the resume can't be
        written, the previous source is put back.
        """
        with self._lock:
            current = self.load()
            if (None if current is None else profile_version(current)) != expected_version:
                raise ProfileConflict("the profile changed since it was loaded; reload and try again")
            previous = self.source_path.read_bytes() if self.source_path.is_file() else None
            self.save_source(source)
            try:
                self.save(resume)
            except BaseException:
                if previous is None:
                    self.source_path.unlink(missing_ok=True)
                else:
                    _atomic_write(self.source_path, previous)
                raise

    def update(self, change: Callable[[Resume], Resume], *, expected_version: str) -> Resume:
        """Apply ``change`` to the stored profile and save it, atomically.

        ``expected_version`` must match the stored profile's version, so an
        edit made from a stale view is refused instead of silently undoing a
        newer one.
        """
        with self._lock:
            current = self.load()
            if current is None:
                raise ProfileMissing("no profile has been imported")
            if profile_version(current) != expected_version:
                raise ProfileConflict("the profile changed since it was loaded; reload and try again")
            updated = change(current)
            if updated is not current:
                self.save(updated)
            return updated
