"""Per-application archive of exactly what was sent.

Layout::

    <home>/applications/<date>_<company>_<role>[-N]/
        Firstname-Lastname-Resume.pdf   the file that was sent
        resume.tex                      the LaTeX it was built from
        resume.yml                      the resume content at that moment
        application.json                company, role, link, hashes

A folder is assembled in a hidden staging directory and renamed into place
only when every file is written, so a failed export leaves nothing behind.
"""

from __future__ import annotations

import hashlib
import io
import json
import logging
import os
import re
import shutil
import tempfile
import threading
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from pypdf.errors import PyPdfError

from app.export.naming import application_dir_name, pdf_filename, pdf_title
from app.export.pages import page_count
from app.latex.render import PdfMetadata, render_resume
from app.models.resume import Resume
from app.profile.store import _yaml, profile_version

__all__ = [
    "ApplicationArchive",
    "ApplicationNotFound",
    "ApplicationRecord",
    "ApplicationRequest",
    "ExportDocument",
    "export_document",
]

log = logging.getLogger(__name__)

META_FILE = "application.json"
ATTACHMENTS = frozenset({"posting.txt", "tailoring.json", "rewordings.json", "skills.json"})
_ID_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}_[a-z0-9-]+_[a-z0-9-]+$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


def _no_control_chars(value: str) -> str:
    if _CONTROL.search(value):
        raise ValueError("must be a single line of text")
    return value


def _http_url(value: str | None) -> str | None:
    if value is None:
        return None
    if not re.match(r"^https?://\S+$", value, re.IGNORECASE):
        raise ValueError("must be an http(s) link")
    return value


Label = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
    AfterValidator(_no_control_chars),
]
JobUrl = Annotated[str | None, StringConstraints(max_length=2000), AfterValidator(_http_url)]


class ApplicationRequest(BaseModel):
    """What the user says about the job; also the API request body (``date`` in JSON)."""

    model_config = ConfigDict(frozen=True, extra="forbid", populate_by_name=True)

    company: Label
    role: Label
    on: date = Field(default_factory=date.today, alias="date")
    job_url: JobUrl = None


class ApplicationRecord(BaseModel):
    model_config = ConfigDict(frozen=True, extra="ignore")

    id: str = ""
    company: str
    role: str
    date: str
    job_url: str | None = None
    created_at: str
    profile_version: str
    pdf_filename: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9-]+\.pdf$")]
    pdf_title: str
    pdf_sha256: str
    pages: int | None = None  # None for records archived before page counts were kept
    tailored: bool = False


class ApplicationNotFound(LookupError):
    pass


Compiler = Callable[[str], bytes]


@dataclass(frozen=True)
class ExportDocument:
    tex: str
    filename: str
    title: str


def export_document(resume: Resume) -> ExportDocument:
    """LaTeX with PDF title/author set, plus the agreed filename."""
    name = " ".join(resume.header.name.split())
    title = pdf_title(name)
    tex = render_resume(resume, pdf_meta=PdfMetadata(title=title, author=name))
    return ExportDocument(tex=tex, filename=pdf_filename(name), title=title)


def _pages_or_none(pdf: bytes) -> int | None:
    try:
        return page_count(pdf)
    except (PyPdfError, ValueError) as exc:  # the PDF is still archived; only the count is unknown
        log.warning("could not count pages of the exported PDF: %s", exc)
        return None


def _yaml_bytes(resume: Resume) -> bytes:
    buffer = io.StringIO()
    _yaml().dump(resume.model_dump(mode="json"), buffer)
    return buffer.getvalue().encode("utf-8")


def _write(path: Path, data: bytes) -> None:
    with open(path, "wb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())


class ApplicationArchive:
    def __init__(self, home: Path) -> None:
        self.root = Path(home) / "applications"
        self._lock = threading.Lock()

    def create(
        self,
        resume: Resume,
        request: ApplicationRequest,
        compiler: Compiler,
        *,
        tailored: bool = False,
        attachments: Mapping[str, bytes] | None = None,
    ) -> ApplicationRecord:
        """Compile ``resume`` and archive it. Raises whatever ``compiler`` raises, writing nothing.

        ``attachments`` are extra files saved alongside; only names in ``ATTACHMENTS`` are allowed.
        """
        attachments = dict(attachments or {})
        unknown = set(attachments) - ATTACHMENTS
        if unknown:
            raise ValueError(f"unsupported attachment names: {sorted(unknown)}")
        doc = export_document(resume)
        pdf = compiler(doc.tex)

        record = ApplicationRecord(
            company=request.company,
            role=request.role,
            date=request.on.isoformat(),
            job_url=request.job_url,
            created_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
            profile_version=profile_version(resume),
            pdf_filename=doc.filename,
            pdf_title=doc.title,
            pdf_sha256=hashlib.sha256(pdf).hexdigest(),
            pages=_pages_or_none(pdf),
            tailored=tailored,
        )
        meta = json.dumps(record.model_dump(exclude={"id"}), indent=2, ensure_ascii=False) + "\n"
        files = {
            record.pdf_filename: pdf,
            "resume.tex": doc.tex.encode("utf-8"),
            "resume.yml": _yaml_bytes(resume),
            META_FILE: meta.encode("utf-8"),
            **attachments,
        }

        with self._lock:
            self.root.mkdir(parents=True, exist_ok=True)
            staging = Path(tempfile.mkdtemp(dir=self.root, prefix=".tmp-"))
            try:
                for filename, data in files.items():
                    _write(staging / filename, data)
                target = self._free_path(application_dir_name(request.on, request.company, request.role))
                os.replace(staging, target)
            except BaseException:
                shutil.rmtree(staging, ignore_errors=True)
                raise
        return record.model_copy(update={"id": target.name})

    def _free_path(self, base: str) -> Path:
        candidate, n = self.root / base, 1
        while candidate.exists():
            n += 1
            candidate = self.root / f"{base}-{n}"
        return candidate

    def _load(self, folder: Path) -> ApplicationRecord:
        data = json.loads((folder / META_FILE).read_text(encoding="utf-8"))
        return ApplicationRecord.model_validate({**data, "id": folder.name})

    def list(self) -> list[ApplicationRecord]:
        if not self.root.is_dir():
            return []
        records = []
        for folder in self.root.iterdir():
            if not folder.is_dir() or folder.name.startswith("."):
                continue
            try:
                records.append(self._load(folder))
            except (OSError, ValueError, ValidationError) as exc:
                log.warning("skipping %s: no valid %s (%s)", folder.name, META_FILE, exc)
        return sorted(records, key=lambda r: (r.date, r.created_at), reverse=True)

    def get(self, application_id: str) -> ApplicationRecord:
        if not _ID_PATTERN.match(application_id):
            raise ApplicationNotFound(application_id)
        folder = self.root / application_id
        try:
            return self._load(folder)
        except (OSError, ValueError, ValidationError) as exc:
            raise ApplicationNotFound(application_id) from exc

    def pdf_path(self, application_id: str) -> Path:
        record = self.get(application_id)
        path = self.root / application_id / record.pdf_filename
        if not path.is_file():
            raise ApplicationNotFound(application_id)
        return path
