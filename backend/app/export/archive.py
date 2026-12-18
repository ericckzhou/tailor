"""Per-application archive of exactly what was sent.

Details live in one row per application in ``<home>/tailor.db`` (see
``app.export.store``). The PDF stays a plain file, so it can be attached to
the application as is::

    <home>/applications/<date>_<company>_<role>[-N].pdf
    <home>/applications/<date>_<company>_<role>[-N].letter.pdf   (the cover letter, if one was sent)

The file name is the application's id (its path is derived from the id, never
stored), so saved PDFs are told apart at a glance. Downloads are still named
``Firstname-Lastname-Resume.pdf`` (``pdf_filename``), the name a company sees.

A PDF is written to a hidden staging file, the row is inserted, the file is
renamed into place, and only then is the row committed, so a failed export
leaves neither a row nor a file behind.
"""

from __future__ import annotations

import hashlib
import io
import json
import logging
import os
import re
import sqlite3
import tempfile
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Annotated, Any, Literal, get_args

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints
from pypdf.errors import PyPdfError

from app.export.naming import application_dir_name, pdf_filename, pdf_title
from app.export.pages import page_count
from app.export.store import COLUMNS, DB_FILE, connect, transaction
from app.latex.compile import Compiler
from app.latex.render import PdfMetadata, render_resume
from app.letter.model import CoverLetter
from app.letter.render import letter_document
from app.models.resume import Resume
from app.profile.store import _yaml, profile_version
from app.tailor.compensation import Compensation

__all__ = [
    "ApplicationArchive",
    "ApplicationDetails",
    "ApplicationNotFound",
    "ApplicationRecord",
    "ApplicationRequest",
    "ApplicationStatus",
    "ExportDocument",
    "JobUrl",
    "export_document",
]

log = logging.getLogger(__name__)

TRASH_DIR = ".trash"  # PDFs of removed applications; hidden like every dot-folder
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


# "assessment": an online coding test, take-home or similar, before or instead of interviews.
ApplicationStatus = Literal["applied", "assessment", "interviewing", "offer", "rejected", "withdrawn"]
STATUSES: frozenset[str] = frozenset(get_args(ApplicationStatus))


BROWSER_CONFIRMATION_PREFIX = "[browser review] "
_RECORD_COLUMNS = f"""applications.*, (
    SELECT CASE WHEN substr(confirmation_note, 1, {len(BROWSER_CONFIRMATION_PREFIX)}) = '{BROWSER_CONFIRMATION_PREFIX}'
                THEN 'browser_reviewed' ELSE 'staged_attestation' END
    FROM application_attempts WHERE application_pk = applications.pk
) AS document_evidence"""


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
    pages: int | None = None  # None when the page count could not be read
    tailored: bool = False
    coverage: float | None = None  # share of the posting shown on the page; None when not tailored
    status: ApplicationStatus = "applied"
    status_updated: str | None = None
    # The pay the posting offered, per ``salary_period``; all None when none was given.
    salary_min: float | None = None
    salary_max: float | None = None
    salary_currency: str | None = None
    salary_period: Literal["year", "month", "hour"] | None = None
    tracking_url: str | None = None  # where the user checks on the application, e.g. a candidate portal
    # The name the cover letter downloads as; None when no letter was sent with the application.
    letter_filename: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9-]+\.pdf$")] | None = None
    pdf_missing: bool = False  # the PDF is no longer at applications/<id>.pdf
    document_evidence: Literal["historical", "staged_attestation", "browser_reviewed"] = "historical"


class ApplicationDetails(BaseModel):
    """How a resume was made: the posting, the tailoring report, its own edits and its source."""

    model_config = ConfigDict(frozen=True)

    posting: str | None = None
    report: dict[str, Any] | None = None
    edits: dict[str, Any] = {}
    tex: str | None = None
    resume_yml: str | None = None
    cover_letter: dict[str, Any] | None = None


class ApplicationNotFound(LookupError):
    pass


class ArchiveProtected(ValueError):
    pass


@dataclass(frozen=True)
class ExportDocument:
    tex: str
    filename: str
    title: str


def export_document(resume: Resume, *, company: str | None = None) -> ExportDocument:
    """LaTeX with PDF title/author set, plus the agreed filename (naming ``company`` when given)."""
    name = " ".join(resume.header.name.split())
    title = pdf_title(name)
    tex = render_resume(resume, pdf_meta=PdfMetadata(title=title, author=name))
    return ExportDocument(tex=tex, filename=pdf_filename(name, company), title=title)


def _pages_or_none(pdf: bytes) -> int | None:
    try:
        return page_count(pdf)
    except (PyPdfError, ValueError) as exc:  # the PDF is still archived; only the count is unknown
        log.warning("could not count pages of the exported PDF: %s", exc)
        return None


def _yaml_text(resume: Resume) -> str:
    buffer = io.StringIO()
    _yaml().dump(resume.model_dump(mode="json"), buffer)
    return buffer.getvalue()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _json_or_none(value: dict | None) -> str | None:
    return None if value is None else json.dumps(value, ensure_ascii=False)


def _load_json(text: str | None) -> dict | None:
    if text is None:
        return None
    try:
        data = json.loads(text)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def _pay_fields(pay: Compensation | None) -> dict[str, Any]:
    if pay is None:
        return {}
    return {
        "salary_min": pay.minimum,
        "salary_max": pay.maximum,
        "salary_currency": pay.currency,
        "salary_period": pay.period,
    }


def _letter_name(trash_name: str) -> str:
    """The trashed cover letter that goes with the trashed resume ``trash_name``."""
    return trash_name.removesuffix(".pdf") + ".letter.pdf"


def write_file(path: Path, data: bytes) -> None:
    with open(path, "wb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())


def insert_row(conn: sqlite3.Connection, row: dict[str, Any]) -> None:
    """Insert one application row; keys must be names from ``COLUMNS``."""
    unknown = set(row) - set(COLUMNS)
    if unknown:
        raise ValueError(f"unknown columns: {sorted(unknown)}")
    names = list(row)
    placeholders = ", ".join("?" for _ in names)
    conn.execute(f"INSERT INTO applications ({', '.join(names)}) VALUES ({placeholders})", [row[n] for n in names])


@dataclass(frozen=True)
class PreparedArchive:
    record: ApplicationRecord
    row: dict[str, Any]
    resume_pdf: bytes
    letter_pdf: bytes | None
    letter_tex: str | None


def prepare_archive(
    resume: Resume, request: ApplicationRequest, compiler: Compiler, *,
    tailored: bool = False, coverage: float | None = None, posting: str | None = None,
    report: dict[str, Any] | None = None, edits: dict[str, Any] | None = None,
    pay: Compensation | None = None, letter: CoverLetter | None = None,
) -> PreparedArchive:
    """Render once for staging; never publishes an archive or records a submission."""
    doc = export_document(resume, company=request.company)
    pdf = compiler(doc.tex)
    letter_doc = (
        letter_document(resume.header, letter, company=request.company, on=request.on) if letter is not None else None
    )
    letter_pdf = compiler(letter_doc.tex) if letter_doc is not None else None
    record = ApplicationRecord(
        company=request.company, role=request.role, date=request.on.isoformat(), job_url=request.job_url,
        created_at=_now(), profile_version=profile_version(resume), pdf_filename=doc.filename,
        pdf_title=doc.title, pdf_sha256=hashlib.sha256(pdf).hexdigest(), pages=_pages_or_none(pdf),
        tailored=tailored, coverage=coverage, letter_filename=letter_doc.filename if letter_doc is not None else None,
        **_pay_fields(pay),
    )
    row = {
        **record.model_dump(include=set(COLUMNS) - {"id", "status_updated"}),
        "tailored": int(tailored), "posting": posting, "report": _json_or_none(report),
        "edits": _json_or_none(edits or None), "tex": doc.tex, "resume_yml": _yaml_text(resume),
        "cover_letter": _json_or_none(letter.model_dump(mode="json") if letter is not None else None),
    }
    return PreparedArchive(record, row, pdf, letter_pdf, letter_doc.tex if letter_doc else None)


class ApplicationArchive:
    def __init__(self, home: Path) -> None:
        self.home = Path(home)
        self.root = self.home / "applications"
        self.db_path = self.home / DB_FILE
        self._lock = threading.Lock()
        if self.root.is_dir():
            from app.export.legacy import import_folders  # import cycle: legacy builds rows with this module

            import_folders(self)

    # -- writing ---------------------------------------------------------------

    def create(
        self,
        resume: Resume,
        request: ApplicationRequest,
        compiler: Compiler,
        *,
        tailored: bool = False,
        coverage: float | None = None,
        posting: str | None = None,
        report: dict[str, Any] | None = None,
        edits: dict[str, Any] | None = None,
        pay: Compensation | None = None,
        letter: CoverLetter | None = None,
        claim: Callable[[sqlite3.Connection, str], None] | None = None,
    ) -> ApplicationRecord:
        """Compile ``resume`` (and ``letter``, signed from its header) and archive them.

        ``claim(conn, application_id)`` runs in the same write transaction as the new row, so its
        checks and updates commit with it or not at all. Raises whatever ``compiler`` or ``claim``
        raises, writing nothing.
        """
        draft = prepare_archive(
            resume, request, compiler, tailored=tailored, coverage=coverage, posting=posting,
            report=report, edits=edits, pay=pay, letter=letter,
        )
        record, row, pdf, letter_pdf = draft.record, draft.row, draft.resume_pdf, draft.letter_pdf

        with self._lock:
            self.root.mkdir(parents=True, exist_ok=True)
            # (staged file, its bytes, where it goes): the resume, then the letter if any.
            files = [(self._staging(), pdf, self.pdf_file)]
            if letter_pdf is not None:
                files.append((self._staging(), letter_pdf, self.letter_file))
            placed: list[Path] = []
            try:
                for staging, data, _ in files:
                    write_file(staging, data)
                with connect(self.db_path) as conn, transaction(conn):
                    application_id = self._free_id(conn, application_dir_name(request.on, request.company, request.role))
                    insert_row(conn, {**row, "id": application_id})
                    if claim is not None:
                        claim(conn, application_id)
                    for staging, _, where in files:
                        os.replace(staging, where(application_id))
                        placed.append(where(application_id))  # only the commit is left; if it fails, these go too
            except BaseException:
                for path in [*placed, *(staging for staging, _, _ in files)]:
                    path.unlink(missing_ok=True)
                raise
        return record.model_copy(update={"id": application_id})

    def _staging(self) -> Path:
        handle, name = tempfile.mkstemp(dir=self.root, prefix=".tmp-", suffix=".pdf")
        os.close(handle)
        return Path(name)

    def pdf_file(self, application_id: str) -> Path:
        """Where an application's PDF is kept: ``applications/<id>.pdf``."""
        return self.root / f"{application_id}.pdf"

    def letter_file(self, application_id: str) -> Path:
        """Where an application's cover letter PDF is kept: ``applications/<id>.letter.pdf``."""
        return self.root / f"{application_id}.letter.pdf"

    def _free_id(self, conn: sqlite3.Connection, base: str) -> str:
        candidate, n = base, 1
        while (
            self.pdf_file(candidate).exists()
            or self.letter_file(candidate).exists()
            or (self.root / candidate).exists()  # a folder from the older layout
            or self._live_row(conn, candidate) is not None
            or conn.execute("SELECT 1 FROM application_attempts WHERE archive_id = ?", (candidate,)).fetchone() is not None
        ):
            n += 1
            candidate = f"{base}-{n}"
        return candidate

    def set_status(self, application_id: str, status: ApplicationStatus) -> ApplicationRecord:
        """Record where the application stands. Only the row's status changes."""
        if status not in STATUSES:
            raise ValueError(f"unknown status: {status!r}")
        with self._lock, connect(self.db_path) as conn, transaction(conn):
            if self._live_row(conn, self._checked(application_id)) is None:
                raise ApplicationNotFound(application_id)
            conn.execute(
                "UPDATE applications SET status = ?, status_updated = ? WHERE id = ? AND removed_at IS NULL",
                (status, _now(), application_id),
            )
        return self.get(application_id)

    def set_tracking_url(self, application_id: str, url: str | None) -> ApplicationRecord:
        """Set or clear where the user checks on the application. ``url`` must already be validated."""
        with self._lock, connect(self.db_path) as conn, transaction(conn):
            if self._live_row(conn, self._checked(application_id)) is None:
                raise ApplicationNotFound(application_id)
            conn.execute(
                "UPDATE applications SET tracking_url = ? WHERE id = ? AND removed_at IS NULL",
                (url, application_id),
            )
        return self.get(application_id)

    def expire(self, days: int, *, today: date) -> int:
        """Mark rejected every application still at "applied" whose date is ``days`` or more before ``today``.

        Only applications whose status was never changed by hand are touched, so one the user
        set back to "applied" stays that way. Returns how many were marked.
        """
        if days < 1:
            raise ValueError("days must be at least 1")
        if not self.db_path.exists():
            return 0
        cutoff = date.fromordinal(today.toordinal() - days).isoformat()
        with self._lock, connect(self.db_path) as conn, transaction(conn):
            cursor = conn.execute(
                "UPDATE applications SET status = 'rejected', status_updated = ?"
                " WHERE status = 'applied' AND status_updated IS NULL AND removed_at IS NULL AND date <= ?",
                (_now(), cutoff),
            )
            return cursor.rowcount

    def remove(self, application_id: str) -> None:
        """Take an application off the list. The row is kept and its PDF moves to ``applications/.trash``."""
        with self._lock, connect(self.db_path) as conn, transaction(conn):
            live = self._live_row(conn, self._checked(application_id))
            if live is None:
                raise ApplicationNotFound(application_id)
            if conn.execute("SELECT 1 FROM application_attempts WHERE application_pk = ?", (live["pk"],)).fetchone():
                raise ArchiveProtected("confirmed submission evidence cannot be removed")
            pdf, letter = self.pdf_file(application_id), self.letter_file(application_id)
            trash, trash_name = self.root / TRASH_DIR, None
            if pdf.is_file() or letter.is_file():
                trash.mkdir(exist_ok=True)
                stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                trash_name, n = f"{application_id}_{stamp}.pdf", 1
                while (trash / trash_name).exists() or (trash / _letter_name(trash_name)).exists():
                    n += 1
                    trash_name = f"{application_id}_{stamp}-{n}.pdf"
            conn.execute(
                "UPDATE applications SET removed_at = ?, trash_name = ? WHERE id = ? AND removed_at IS NULL",
                (_now(), trash_name, application_id),
            )
            if trash_name is not None:
                if pdf.is_file():
                    os.replace(pdf, trash / trash_name)
                if letter.is_file():
                    os.replace(letter, trash / _letter_name(trash_name))

    def restore(self, application_id: str) -> ApplicationRecord:
        """Put the most recently removed application with this id back on the list.

        If the id has been taken again since, the restored one gets the next free ``-N`` id.
        """
        self._checked(application_id)
        with self._lock, connect(self.db_path) as conn, transaction(conn):
            row = conn.execute(
                "SELECT pk, trash_name FROM applications WHERE id = ? AND removed_at IS NOT NULL"
                " ORDER BY removed_at DESC, pk DESC LIMIT 1",
                (application_id,),
            ).fetchone()
            if row is None:
                raise ApplicationNotFound(application_id)
            restored_id = self._free_id(conn, application_id)
            conn.execute(
                "UPDATE applications SET id = ?, removed_at = NULL, trash_name = NULL WHERE pk = ?",
                (restored_id, row["pk"]),
            )
            if row["trash_name"]:
                trash = self.root / TRASH_DIR
                moves = (
                    (trash / row["trash_name"], self.pdf_file(restored_id)),
                    (trash / _letter_name(row["trash_name"]), self.letter_file(restored_id)),
                )
                for trashed, target in moves:
                    if trashed.is_file():
                        self.root.mkdir(parents=True, exist_ok=True)
                        os.replace(trashed, target)
        return self.get(restored_id)

    # -- reading ---------------------------------------------------------------

    def list(self, *, readonly: bool = False) -> list[ApplicationRecord]:
        if not self.db_path.exists():
            return []
        with connect(self.db_path, readonly=readonly) as conn:
            rows = conn.execute(
                f"SELECT {_RECORD_COLUMNS} FROM applications WHERE removed_at IS NULL ORDER BY date DESC, created_at DESC, pk DESC"
            ).fetchall()
        return [self._record(row) for row in rows]

    def get(self, application_id: str) -> ApplicationRecord:
        return self._record(self._row(application_id))

    def details(self, application_id: str) -> ApplicationDetails:
        row = self._row(application_id)
        return ApplicationDetails(
            posting=row["posting"],
            report=_load_json(row["report"]),
            edits=_load_json(row["edits"]) or {},
            tex=row["tex"],
            resume_yml=row["resume_yml"],
            cover_letter=_load_json(row["cover_letter"]),
        )

    def pdf_path(self, application_id: str) -> Path:
        record = self.get(application_id)
        path = self.pdf_file(record.id)
        if not path.is_file():
            raise ApplicationNotFound(application_id)
        return path

    def letter_path(self, application_id: str) -> Path:
        """The cover letter PDF; ApplicationNotFound when none was sent or the file is gone."""
        record = self.get(application_id)
        path = self.letter_file(record.id)
        if record.letter_filename is None or not path.is_file():
            raise ApplicationNotFound(application_id)
        return path

    def _row(self, application_id: str) -> sqlite3.Row:
        self._checked(application_id)
        if not self.db_path.exists():
            raise ApplicationNotFound(application_id)
        with connect(self.db_path) as conn:
            row = self._live_row(conn, application_id)
        if row is None:
            raise ApplicationNotFound(application_id)
        return row

    @staticmethod
    def _checked(application_id: str) -> str:
        if not _ID_PATTERN.match(application_id):
            raise ApplicationNotFound(application_id)
        return application_id

    @staticmethod
    def _live_row(conn: sqlite3.Connection, application_id: str) -> sqlite3.Row | None:
        return conn.execute(
            f"SELECT {_RECORD_COLUMNS} FROM applications WHERE id = ? AND removed_at IS NULL", (application_id,)
        ).fetchone()

    def _record(self, row: sqlite3.Row) -> ApplicationRecord:
        data = {key: row[key] for key in row.keys() if key in ApplicationRecord.model_fields}
        data["document_evidence"] = data.get("document_evidence") or "historical"
        status = data.get("status")
        if status not in STATUSES:
            data["status"] = "applied"
        data["tailored"] = bool(data["tailored"])
        data["pdf_missing"] = not self.pdf_file(row["id"]).is_file()
        return ApplicationRecord.model_validate(data)
