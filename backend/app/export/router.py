"""Export API: download the profile as a PDF, and archive one per application."""

from __future__ import annotations

import sqlite3
from dataclasses import asdict
from datetime import date
from typing import Annotated, Callable, Literal, TypeVar

from fastapi import APIRouter, HTTPException, Path, Query, Request, status
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.export.archive import (
    ApplicationArchive,
    ApplicationNotFound,
    ApplicationRecord,
    ApplicationRequest,
    ApplicationStatus,
    ArchiveProtected,
    JobUrl,
    export_document,
    prepare_archive,
)
from app.export.attempts import ApplicationAttempts, AttemptConflict, AttemptNotFound, live_attempt, recorded_application
from app.export.identity import job_key
from app.export.events import ApplicationEvents, EventBody, EventNotFound
from app.export.matching import find_earlier
from app.export.fit import FitResult, tailor_to_fit
from app.latex.compile import CompileError, Compiler
from app.letter.check import check_letter, letter_ok, letter_problems
from app.letter.model import CoverLetter
from app.lexicon import default_lexicon
from app.models.resume import Resume
from app.preferences.router import apply_auto_reject
from app.profile.store import ProfileStore, profile_version
from app.tailor.compensation import Compensation, guess_compensation
from app.tailor.plan import TailorOptions, tailor
from app.tailor.posting import MAX_POSTING_CHARS
from app.tailor.arrangement import Arrangement
from app.tailor.rewordings import AddedTerms, Rewordings, WordingChoices
from app.tailor.skill_edits import SkillEdits
from app.to_apply.store import link_application

__all__ = ["router"]

router = APIRouter(tags=["export"])


class CreateApplicationBody(ApplicationRequest):
    """An application; with ``posting``, the archived resume is tailored to it."""

    posting: str | None = Field(default=None, min_length=1, max_length=MAX_POSTING_CHARS)
    compensation: str | None = Field(default=None, max_length=200)
    options: TailorOptions | None = None
    fit_one_page: bool = False
    rewordings: Rewordings = {}
    skills: SkillEdits = {}
    wordings: WordingChoices = {}
    terms: AddedTerms = {}
    arrangement: Arrangement = Arrangement()
    # Sent along with the resume; every paragraph must pass its fact-check.
    cover_letter: CoverLetter | None = None
    # Optional queue association. Staging never marks this job applied.
    queue_id: str | None = Field(default=None, pattern=r"^q_[A-Za-z0-9_-]{8,40}$")

    @model_validator(mode="after")
    def _options_need_posting(self) -> "CreateApplicationBody":
        tailoring = (
            self.options is not None or self.fit_one_page or self.rewordings or self.skills or self.wordings or self.terms
            or not self.arrangement.is_empty()
        )
        if tailoring and self.posting is None:
            raise ValueError("options, fit_one_page, rewordings, skills, wordings, terms and arrangement only apply when a posting is given")
        if self.cover_letter is not None and self.posting is None:
            raise ValueError("a cover letter is only saved with a posting")
        return self

    @model_validator(mode="after")
    def _readable_pay(self) -> "CreateApplicationBody":
        if self.compensation is not None and self.compensation.strip() and self.pay() is None:
            raise ValueError(f"could not read an amount with a currency from compensation {self.compensation!r}")
        return self

    def pay(self) -> Compensation | None:
        """The pay in ``compensation``; None when it is blank."""
        return guess_compensation(self.compensation) if self.compensation else None


class StatusBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: ApplicationStatus


class TrackingUrlBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tracking_url: JobUrl  # required; null clears it


MAX_EVENT_RANGE_DAYS = 400  # a 6-week month view or a year of upcoming events, with room to spare


def layout_info(fit: FitResult) -> dict:
    return {
        "pages": fit.pages,
        "fits": fit.fits,
        "options": fit.options.model_dump(),
        "attempts": fit.attempts,
    }


def _reuse(tex: str, pdf: bytes, compiler: Compiler) -> Compiler:
    """A compiler that returns ``pdf`` for ``tex`` without compiling it again."""
    return lambda source: pdf if source == tex else compiler(source)


def _profile(request: Request) -> Resume:
    store: ProfileStore = request.app.state.store
    resume = store.load()
    if resume is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no profile has been imported")
    return resume


def _compiler(request: Request) -> Compiler:
    compiler = request.app.state.compiler
    if compiler is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "pdflatex is not installed or not on PATH")
    return compiler


def _archive(request: Request) -> ApplicationArchive:
    return request.app.state.applications


def _events(request: Request) -> ApplicationEvents:
    return ApplicationEvents(_archive(request))


def _attachment(filename: str) -> dict[str, str]:
    # Filenames are ASCII [A-Za-z0-9-] by construction, so no quoting is needed.
    return {"content-disposition": f'attachment; filename="{filename}"'}


@router.get("/api/profile/resume.pdf")
def profile_pdf(request: Request) -> Response:
    doc = export_document(_profile(request))
    compiler = _compiler(request)
    try:
        pdf = compiler(doc.tex)
    except CompileError as exc:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, str(exc)) from exc
    return Response(pdf, media_type="application/pdf", headers=_attachment(doc.filename))


@router.post("/api/applications", status_code=status.HTTP_201_CREATED)
def create_application(body: CreateApplicationBody, request: Request) -> dict:
    """Record an application already submitted; to have the extension fill a form, stage an attempt instead."""
    _require_human(request)
    resume = _profile(request)
    compiler = _compiler(request)
    try:
        key: str | None = job_key(body.job_url, body.company, body.role)
    except ValueError:
        key = None  # staging needs a valid key, so no attempt can hold this job by key

    def claim(conn: sqlite3.Connection, application_id: str) -> None:
        # In the archive's write transaction (BEGIN IMMEDIATE), as staging checks recorded
        # applications in its own: whichever commits first, the other sees it and is refused.
        live = live_attempt(conn, key, body.queue_id)
        if live is not None:
            raise AttemptConflict(f"an application attempt for this job is open ({live}); confirm or cancel it instead")
        earlier = recorded_application(conn, key, body.company, body.role, besides=application_id)
        if earlier is not None:
            raise AttemptConflict(f"you already recorded this job as {earlier}; open that record, or delete it to record again")
        if body.queue_id is not None:
            queued = conn.execute("SELECT application_id FROM queue WHERE id = ?", (body.queue_id,)).fetchone()
            if queued is not None and queued["application_id"] is not None:
                raise AttemptConflict(f"this queued job is already recorded as {queued['application_id']}")
            link_application(conn, body.queue_id, application_id)  # a job removed meanwhile is simply not marked

    def archive(*args, **kwargs) -> ApplicationRecord:
        return _archive(request).create(*args, claim=claim, **kwargs)

    try:
        record = _render(body, resume, compiler, archive)
    except AttemptConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    return record.model_dump()


Built = TypeVar("Built")


def _render(body: CreateApplicationBody, resume: Resume, compiler: Compiler,
            build: Callable[..., Built] = prepare_archive) -> Built:
    """Check the letter, tailor ``resume`` to the posting and hand it to ``build`` (stage or archive)."""
    if body.cover_letter is not None:
        checks = check_letter(
            body.cover_letter, resume, default_lexicon(),
            terms=body.terms, skills=body.skills, company=body.company, role=body.role,
        )  # fmt: skip
        if not letter_ok(checks):
            problems = "; ".join(letter_problems(checks))
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"the cover letter says more than your profile backs up: {problems}")
    coverage: float | None = None
    report: dict | None = None
    edits: dict = {}
    try:
        if body.posting is not None:
            options = body.options or TailorOptions()
            details: dict = {}
            if body.fit_one_page:
                fit = tailor_to_fit(
                    resume, body.posting, default_lexicon(), options, compiler,
                    rewordings=body.rewordings, skills=body.skills, wordings=body.wordings, terms=body.terms,
                    arrangement=body.arrangement,
                )  # fmt: skip
                result, compiler = fit.result, _reuse(fit.tex, fit.pdf, compiler)
                details["layout"] = layout_info(fit)
            else:
                result = tailor(
                    resume, body.posting, default_lexicon(), options,
                    rewordings=body.rewordings, skills=body.skills, wordings=body.wordings, terms=body.terms,
                    arrangement=body.arrangement,
                )  # fmt: skip
            resume, coverage = result.resume, result.report.coverage
            report = {**asdict(result.report), **details}
            # This resume's own edits: only those that made it onto the page.
            made = {
                "rewordings": {k: v for k, v in body.rewordings.items() if k in result.report.reworded_bullets},
                "skills": {k: v for k, v in body.skills.items() if k in result.report.edited_skills},
                "terms": {k: v for k, v in body.terms.items() if k in result.report.reworded_bullets},
                "arrangement": {} if body.arrangement.is_empty() else body.arrangement.model_dump(),
            }
            edits = {kind: edit for kind, edit in made.items() if edit}
        return build(
            resume, body, compiler, tailored=body.posting is not None, coverage=coverage,
            posting=body.posting, report=report, edits=edits, pay=body.pay(), letter=body.cover_letter,
        )  # fmt: skip
    except CompileError as exc:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, str(exc)) from exc


AttemptId = Annotated[str, Path(pattern=r"^a_[0-9a-f]{32}$")]


class ReviewBinding(BaseModel):
    model_config = ConfigDict(extra="forbid")
    generation: int = Field(gt=0, strict=True)
    manifest_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class Approval(ReviewBinding):
    decision: Literal["approve_for_manual_submission"]


class Confirmation(ReviewBinding):
    decision: Literal["submitted"]
    note: str | None = Field(default=None, max_length=500)


class Resolution(ReviewBinding):
    decision: Literal["cancelled", "submission_unknown", "not_submitted"]


class RestageBody(CreateApplicationBody):
    previous_generation: int = Field(gt=0, strict=True)


class EmptyBody(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _attempts(request: Request) -> ApplicationAttempts:
    return request.app.state.attempts


def _require_human(request: Request) -> None:
    """Refuse the agent here too, whatever the guard's allow-list says: these actions are yours."""
    if getattr(request.state, "principal", None) == "agent":
        raise HTTPException(403, "the agent may not record, approve, confirm or resolve a submission")


def _trusted_review(request: Request) -> None:
    # Not a security boundary (see app.core.security): any local program can send
    # an Origin header. The middleware has already validated the Origin, UI header and JSON body.
    _require_human(request)
    if not request.headers.get("origin"):
        raise HTTPException(403, "review actions require a trusted local UI Origin")


def _attempt_action(action, *args, **kwargs):
    try:
        return action(*args, **kwargs)
    except AttemptNotFound as exc:
        raise HTTPException(404, str(exc)) from exc
    except AttemptConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except (OSError, sqlite3.OperationalError, sqlite3.IntegrityError) as exc:
        raise HTTPException(503, "local storage operation failed; inspect this attempt before retrying") from exc


def _stage(request: Request, body: CreateApplicationBody, attempt_id: str | None = None,
           previous_generation: int | None = None) -> dict:
    service = _attempts(request)
    queue_revision = None
    if body.queue_id:
        queued, queue_revision = _attempt_action(service.queue_snapshot, body.queue_id)
        if (body.posting is not None and body.posting != queued["posting"]) or (
            queued["job_url"] and body.job_url is not None and body.job_url != queued["job_url"]
        ):
            raise HTTPException(409, "posting and job URL must match the current queue item")
        body = body.model_copy(update={"posting": queued["posting"], "job_url": queued["job_url"] or body.job_url})
    try:
        job_key(body.job_url, body.company, body.role)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    resume = _profile(request)
    draft = _render(body, resume, _compiler(request))
    staged = _attempt_action(service.stage, draft, body.model_dump(mode="json", by_alias=True),
                             queue_id=body.queue_id, queue_revision=queue_revision, profile_revision=profile_version(resume),
                             attempt_id=attempt_id, previous_generation=previous_generation)
    # A warning only: an exact job_key match was already refused above. These are looser matches
    # (the same link, or the same company and a similar role) for the user to look at.
    earlier = find_earlier(_archive(request).list(), company=body.company, role=body.role, url=body.job_url)
    return {**staged, "possible_duplicates": [
        {"id": m.record.id, "company": m.record.company, "role": m.record.role, "date": m.record.date} for m in earlier
    ]}


@router.post("/api/application-attempts", status_code=201)
def stage_application(body: CreateApplicationBody, request: Request) -> dict:
    return _stage(request, body)


@router.post("/api/application-attempts/{attempt_id}/restage", status_code=201)
def restage_application(attempt_id: AttemptId, body: RestageBody, request: Request) -> dict:
    stage = CreateApplicationBody.model_validate(body.model_dump(exclude={"previous_generation"}))
    return _stage(request, stage, attempt_id, body.previous_generation)


@router.get("/api/application-attempts")
def list_attempts(request: Request) -> dict:
    return {"attempts": _attempt_action(_attempts(request).list_attempts, readonly=request.state.principal == "agent")}


@router.get("/api/application-attempts/{attempt_id}")
def get_attempt(attempt_id: AttemptId, request: Request) -> dict:
    return _attempt_action(_attempts(request).get, attempt_id, readonly=request.state.principal == "agent")


@router.get("/api/application-attempts/{attempt_id}/generations/{number}/{kind}.pdf")
def staged_pdf(attempt_id: AttemptId, number: Annotated[int, Path(gt=0)], kind: Literal["resume", "letter"], request: Request) -> Response:
    pdf, filename = _attempt_action(_attempts(request).artifact, attempt_id, number, kind)
    return Response(pdf, media_type="application/pdf", headers=_attachment(filename))


@router.post("/api/application-attempts/{attempt_id}/approve")
def approve_application(attempt_id: AttemptId, body: Approval, request: Request) -> dict:
    _trusted_review(request)
    resume = request.app.state.store.load()
    return _attempt_action(_attempts(request).approve, attempt_id, body.generation, body.manifest_sha256,
                           profile_version(resume) if resume else None)


@router.post("/api/application-attempts/{attempt_id}/confirm")
def confirm_application(attempt_id: AttemptId, body: Confirmation, request: Request) -> dict:
    """You sent these documents. A staged attempt is approved on the way, with drift since staging
    recorded as a warning (the archive must hold what was sent); /approve before sending stays strict."""
    _trusted_review(request)
    resume = request.app.state.store.load()
    return _attempt_action(_attempts(request).confirm_submitted, attempt_id, body.generation, body.manifest_sha256,
                           body.note, profile_version(resume) if resume else None)


@router.post("/api/application-attempts/{attempt_id}/resolve")
def resolve_application(attempt_id: AttemptId, body: Resolution, request: Request) -> dict:
    _trusted_review(request)
    return _attempt_action(_attempts(request).resolve, attempt_id, body.generation, body.manifest_sha256, body.decision)


@router.post("/api/application-attempts/{attempt_id}/purge")
def purge_application(attempt_id: AttemptId, body: EmptyBody, request: Request) -> dict:
    """Delete the staged documents of an attempt you cancelled or didn't submit."""
    _trusted_review(request)
    return _attempt_action(_attempts(request).purge, attempt_id)


@router.post("/api/application-attempts/{attempt_id}/finalize")
def finalize_application(attempt_id: AttemptId, body: EmptyBody, request: Request) -> dict:
    _require_human(request)
    return _attempt_action(_attempts(request).finalize, attempt_id)


@router.get("/api/applications")
def list_applications(request: Request) -> dict:
    if request.state.principal == "agent":
        fields = {"id", "company", "role", "date", "job_url", "status"}
        return {"applications": [r.model_dump(include=fields) for r in _archive(request).list(readonly=True)]}
    apply_auto_reject(request)
    return {"applications": [r.model_dump() for r in _archive(request).list()]}


@router.get("/api/applications/earlier")
def earlier_applications(
    request: Request,
    company: str | None = Query(default=None, max_length=200),
    role: str | None = Query(default=None, max_length=200),
    url: str | None = Query(default=None, max_length=2000),
) -> dict:
    """Applications already made for this job: the same posting link, or the same company and a similar role."""
    records = _archive(request).list(readonly=request.state.principal == "agent")
    found = find_earlier(records, company=company, role=role, url=url)
    return {
        "applications": [
            {"id": m.record.id, "company": m.record.company, "role": m.record.role, "date": m.record.date,
             "status": m.record.status, "reason": m.reason}
            for m in found
        ]
    }  # fmt: skip


@router.put("/api/applications/{application_id}/status")
def update_application_status(application_id: str, body: StatusBody, request: Request) -> dict:
    try:
        if body.status == "applied":
            existing = _archive(request).get(application_id)
            if existing.status != "applied":
                raise HTTPException(409, "the recruiting status endpoint cannot mark a submission applied")
            return existing.model_dump()
        return _archive(request).set_status(application_id, body.status).model_dump()
    except ApplicationNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such application") from exc


@router.post("/api/applications/{application_id}/remove")
def remove_application(application_id: str, request: Request) -> dict:
    try:
        _archive(request).remove(application_id)
    except ApplicationNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such application") from exc
    except ArchiveProtected as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"removed": application_id}


@router.post("/api/applications/{application_id}/restore")
def restore_application(application_id: str, request: Request) -> dict:
    """Undo a delete. The restored record's id differs if the old one has been taken again."""
    try:
        return _archive(request).restore(application_id).model_dump()
    except ApplicationNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no deleted application with that id") from exc


@router.get("/api/applications/{application_id}/resume.pdf")
def application_pdf(application_id: str, request: Request) -> FileResponse:
    archive = _archive(request)
    try:
        path = archive.pdf_path(application_id)
        filename = archive.get(application_id).pdf_filename  # the name a company sees, not the file's own
    except ApplicationNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such application") from exc
    return FileResponse(path, media_type="application/pdf", headers=_attachment(filename))


@router.get("/api/applications/{application_id}/cover-letter.pdf")
def application_letter_pdf(application_id: str, request: Request) -> FileResponse:
    archive = _archive(request)
    try:
        path = archive.letter_path(application_id)
        filename = archive.get(application_id).letter_filename or "Cover-Letter.pdf"
    except ApplicationNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no cover letter for that application") from exc
    return FileResponse(path, media_type="application/pdf", headers=_attachment(filename))


@router.put("/api/applications/{application_id}/tracking-url")
def update_tracking_url(application_id: str, body: TrackingUrlBody, request: Request) -> dict:
    try:
        return _archive(request).set_tracking_url(application_id, body.tracking_url).model_dump()
    except ApplicationNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such application") from exc


@router.get("/api/applications/{application_id}/events")
def list_application_events(application_id: str, request: Request) -> dict:
    try:
        return {"events": [e.model_dump() for e in _events(request).list_for(application_id)]}
    except ApplicationNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such application") from exc


@router.post("/api/applications/{application_id}/events", status_code=status.HTTP_201_CREATED)
def add_application_event(application_id: str, body: EventBody, request: Request) -> dict:
    try:
        return _events(request).add(application_id, body).model_dump()
    except ApplicationNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such application") from exc


@router.put("/api/applications/{application_id}/events/{event_id}")
def update_application_event(application_id: str, event_id: int, body: EventBody, request: Request) -> dict:
    try:
        return _events(request).update(application_id, event_id, body).model_dump()
    except (ApplicationNotFound, EventNotFound) as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such milestone") from exc


@router.post("/api/applications/{application_id}/events/{event_id}/remove")
def remove_application_event(application_id: str, event_id: int, request: Request) -> dict:
    try:
        _events(request).remove(application_id, event_id)
    except (ApplicationNotFound, EventNotFound) as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such milestone") from exc
    return {"removed": event_id}


@router.get("/api/events")
def events_between(
    request: Request,
    start: date = Query(alias="from"),
    end: date = Query(alias="to"),
) -> dict:
    """Milestones of listed applications from ``from`` through ``to`` (inclusive, local dates)."""
    if end < start:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "'to' must not be before 'from'")
    if (end - start).days > MAX_EVENT_RANGE_DAYS:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"ask for at most {MAX_EVENT_RANGE_DAYS} days at a time")
    found = _events(request).between(start.isoformat(), end.isoformat())
    return {"events": [e.model_dump() for e in found]}
