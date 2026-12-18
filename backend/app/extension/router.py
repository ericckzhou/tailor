"""Extension API.

``ui_router`` serves the app's own pages: pair or disconnect the extension, and
read a posting it captured. ``ext_router`` (``/api/ext/...``) serves only the
extension; the request guard lets a call in there only with the paired token,
and never with the UI's own header alone.
"""

from __future__ import annotations

import hmac
import json
from dataclasses import asdict
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path, Query, Request, status
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app import __version__
from app.answers.model import BankFull, CustomAnswer, keep_custom, remove_custom
from app.answers.router import answers_payload
from app.answers.store import AnswerStore
from app.core.security import EXTENSION_PREFIX
from app.export.archive import ApplicationArchive, ApplicationNotFound, ApplicationRecord, JobUrl
from app.export.matching import find_earlier, normalize_url
from app.export.identity import job_key
from app.export.router import (
    Approval, AttemptId, Confirmation, _attempt_action, _attempts, application_letter_pdf, application_pdf, staged_pdf,
)
from app.extension.captures import Capture, CaptureBox
from app.to_apply.answers import prepared_drafts
from app.to_apply.router import queue_job
from app.to_apply.store import JobQueue
from app.extension.history import history
from app.extension.match import MatchRequest, match_fields
from app.extension.pairing import PairingStore
from app.letter.check import check_passage
from app.lexicon import default_lexicon
from app.models.resume import Resume
from app.profile.store import ProfileStore, _yaml, profile_version
from app.rewrite.provider import RewriterError, RewriterTimeout
from app.rewrite.router import _required_rewriter
from app.screening.draft import (
    ANSWER_SUBJECT,
    Draft,
    MAX_EVIDENCE,
    MAX_QUESTIONS,
    JobContext,
    ScreeningQuestion,
    draft_answers,
)
from app.tailor.posting import MAX_POSTING_CHARS

__all__ = ["ext_router", "ui_router"]

MAX_RECENT = 15

ui_router = APIRouter(tags=["extension"])
ext_router = APIRouter(prefix=EXTENSION_PREFIX.rstrip("/"), tags=["extension"])


def _pairing(request: Request) -> PairingStore:
    return request.app.state.pairing


def _captures(request: Request) -> CaptureBox:
    return request.app.state.captures


def _archive(request: Request) -> ApplicationArchive:
    return request.app.state.applications


# -- the app's own pages --------------------------------------------------------


@ui_router.get("/api/extension")
def extension_status(request: Request) -> dict:
    return _pairing(request).status()


@ui_router.post("/api/extension/pair")
def pair_extension(request: Request) -> dict:
    """A new token for the extension; shown once. Any earlier token stops working."""
    token = _pairing(request).pair()
    return {**_pairing(request).status(), "token": token}


@ui_router.post("/api/extension/unpair")
def unpair_extension(request: Request) -> dict:
    _pairing(request).unpair()
    return _pairing(request).status()


@ui_router.get("/api/captures/{capture_id}")
def read_capture(capture_id: Annotated[str, StringConstraints(max_length=40)], request: Request) -> dict:
    capture = _captures(request).get(capture_id)
    if capture is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "that captured posting is gone; capture it again")
    return {"url": capture.url, "title": capture.title, "company": capture.company, "text": capture.text}


# -- the extension ---------------------------------------------------------------


class CaptureBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: JobUrl = None
    title: str = Field(default="", max_length=300)
    company: str = Field(default="", max_length=200)
    text: str = Field(min_length=1, max_length=MAX_POSTING_CHARS)


def _application(record: ApplicationRecord) -> dict:
    return {
        "id": record.id,
        "company": record.company,
        "role": record.role,
        "date": record.date,
        "job_url": record.job_url,
        "tracking_url": record.tracking_url,
        "status": record.status,
        "pdf_filename": None if record.pdf_missing else record.pdf_filename,
        "letter_filename": record.letter_filename,
    }


@ext_router.get("/hello")
def hello() -> dict:
    """Lets the extension check its token and that it reached this app."""
    return {"app": "tailor", "version": __version__}


@ext_router.get("/answers")
def extension_answers(request: Request) -> dict:
    """Every answer to fill: the saved ones, with the resume header filling the gaps.

    ``employers`` are the companies on the resume, so a saved "No" to "have you worked for X
    before?" is never typed into a form whose X is one of them."""
    payload = answers_payload(request)
    merged = {**payload["from_resume"], **payload["answers"]}
    resume = request.app.state.store.load()
    employers = sorted({job.company for job in resume.experience}) if resume is not None else []
    return {
        "fields": payload["fields"],
        "answers": merged,
        "custom": payload["custom"],
        "work_rights": payload["work_rights"],
        "employers": employers,
    }


@ext_router.post("/postings", status_code=status.HTTP_201_CREATED)
def capture_posting(body: CaptureBody, request: Request) -> dict:
    """Keep a posting read off the current page until the Tailor tab picks it up."""
    capture = Capture(url=body.url, title=body.title.strip(), company=body.company.strip(), text=body.text)
    key = _captures(request).add(capture)
    return {"id": key, "path": f"/#tailor/capture/{key}"}


@ext_router.post("/queue", status_code=status.HTTP_201_CREATED)
def queue_posting(body: CaptureBody, request: Request) -> dict:
    """Put the posting on the current page in the "To apply" queue (409 when its link is already there)."""
    item = queue_job(
        request, posting=body.text,
        company=body.company.strip() or None, role=body.title.strip() or None, job_url=body.url,
    )  # fmt: skip
    return {"id": item.id, "company": item.company, "role": item.role}


@ext_router.get("/applications")
def extension_applications(
    request: Request,
    url: Annotated[str | None, Query(max_length=2000)] = None,
    company: Annotated[str | None, Query(max_length=200)] = None,
    role: Annotated[str | None, Query(max_length=200)] = None,
) -> dict:
    """Applications that look like the page's job (``matches``) and the most recent ones."""
    records = _archive(request).list()
    matched = [e.record for e in find_earlier(records, company=company, role=role, url=url)]
    link = normalize_url(url) if url else None
    if link:
        seen = {r.id for r in matched}
        matched += [r for r in records if r.id not in seen and r.tracking_url and normalize_url(r.tracking_url) == link]
    return {"matches": [_application(r) for r in matched], "recent": [_application(r) for r in records[:MAX_RECENT]]}


@ext_router.get("/applications/{application_id}")
def extension_application(application_id: str, request: Request) -> dict:
    try:
        return _application(_archive(request).get(application_id))
    except ApplicationNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such application") from exc


@ext_router.get("/applications/{application_id}/resume.pdf")
def extension_resume(application_id: str, request: Request) -> FileResponse:
    return application_pdf(application_id, request)


@ext_router.get("/applications/{application_id}/cover-letter.pdf")
def extension_letter(application_id: str, request: Request) -> FileResponse:
    return application_letter_pdf(application_id, request)


@ext_router.get("/attempts")
def extension_attempts(request: Request) -> dict:
    """Staged applications whose documents may still go onto a form, newest first."""
    return {"attempts": _attempt_action(_attempts(request).attachable)}


@ext_router.get("/attempts/match")
def extension_attempt_match(request: Request, url: Annotated[str, Query(max_length=2000)]) -> dict:
    """The one staged application for exactly this page's job, by its job key; never a guess."""
    try:
        key = job_key(url, "-", "-", embedded_aliases=False)
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
    return {"match": _attempt_action(_attempts(request).match, key)}


@ext_router.get("/attempts/{attempt_id}/generations/{number}/{kind}.pdf")
def extension_attempt_pdf(
    attempt_id: AttemptId, number: Annotated[int, Path(gt=0)], kind: Literal["resume", "letter"], request: Request,
) -> Response:
    return staged_pdf(attempt_id, number, kind, request)


class BrowserDocument(BaseModel):
    url: str = Field(max_length=2000, pattern=r"^https://")
    document_id: str = Field(min_length=1, max_length=128)


class BrowserApproval(Approval, BrowserDocument):
    pass


class BrowserConfirmation(Confirmation, BrowserDocument):
    review_token: str = Field(pattern=r"^[0-9a-f]{64}$")


def _review_token(request: Request, attempt_id: str, body: BrowserApproval | BrowserConfirmation) -> str:
    binding = json.dumps([attempt_id, body.generation, body.manifest_sha256, body.url, body.document_id])
    return hmac.digest(request.app.state.import_key, b"extension-review:" + binding.encode(), "sha256").hex()


@ext_router.post("/attempts/{attempt_id}/approve")
def extension_attempt_approve(attempt_id: AttemptId, body: BrowserApproval, request: Request) -> dict:
    try:
        key = job_key(body.url, "", "", embedded_aliases=False)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    resume = request.app.state.store.load()
    approved = _attempt_action(_attempts(request).approve, attempt_id, body.generation, body.manifest_sha256,
                               profile_version(resume) if resume else None, expected_job_key=key)
    return {**approved, "review_token": _review_token(request, attempt_id, body)}


@ext_router.post("/attempts/{attempt_id}/confirm")
def extension_attempt_confirm(attempt_id: AttemptId, body: BrowserConfirmation, request: Request) -> dict:
    """The user clicked "I submitted this" in the extension, for the documents it attached in that tab:
    confirm and archive after the user reviewed the same generation before sending."""
    if not hmac.compare_digest(body.review_token, _review_token(request, attempt_id, body)):
        raise HTTPException(409, "The documents attached in this tab lack a valid review for this browser document.")
    resume = request.app.state.store.load()
    return _attempt_action(_attempts(request).confirm_submitted, attempt_id, body.generation, body.manifest_sha256,
                           body.note, profile_version(resume) if resume else None, browser_reviewed=True)


@ext_router.get("/history")
def extension_history(request: Request, application_id: str | None = None) -> dict:
    """Jobs, schools and skills for a form's experience step: the application's own tailored resume
    when one is picked (its bullets read as sent), else the profile."""
    resume = _profile(request)
    if application_id:
        try:
            details = _archive(request).details(application_id)
        except (ApplicationNotFound, ValueError) as exc:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "no such application") from exc
        if details.resume_yml:
            try:
                resume = Resume.model_validate(_yaml().load(details.resume_yml))
            except ValueError:
                pass  # an application saved by an older version: the profile still answers
    return history(resume)


@ext_router.post("/match-fields")
def extension_match_fields(body: MatchRequest, request: Request) -> dict:
    """Which saved answer each leftover field asks for; the AI is shown labels, never answers."""
    if not request.app.state.settings.ai_field_match:
        raise HTTPException(403, "AI field matching is disabled for this runtime")
    rewriter = _required_rewriter(request)
    store: AnswerStore = request.app.state.answers
    try:
        matches = match_fields(rewriter, body, store.load())
    except RewriterTimeout as exc:
        raise HTTPException(status.HTTP_504_GATEWAY_TIMEOUT, "the AI took too long to answer") from exc
    except RewriterError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from exc
    return {"matches": matches}


# -- screening questions -------------------------------------------------------------

ApplicationId = Annotated[str, StringConstraints(min_length=1, max_length=200)]
EvidenceId = Annotated[str, StringConstraints(min_length=1, max_length=200)]


class JobBody(BaseModel):
    """The job a form belongs to: a saved application (its company, role, posting and edits), or what the page shows."""

    model_config = ConfigDict(extra="forbid")

    application_id: ApplicationId | None = None
    company: str = Field(default="", max_length=200)
    role: str = Field(default="", max_length=200)


class DraftAnswersBody(JobBody):
    questions: tuple[ScreeningQuestion, ...] = Field(min_length=1, max_length=MAX_QUESTIONS)
    posting: str = Field(default="", max_length=MAX_POSTING_CHARS)
    # The form's address, to find the queued job it belongs to when no application is saved yet.
    page_url: str | None = Field(default=None, max_length=2000)


class CheckAnswerBody(JobBody):
    text: str = Field(min_length=1, max_length=10_000)
    evidence: tuple[EvidenceId, ...] = Field(default=(), max_length=MAX_EVIDENCE)


def _profile(request: Request) -> Resume:
    store: ProfileStore = request.app.state.store
    resume = store.load()
    if resume is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no profile has been imported")
    return resume


def _edits(value: object) -> dict[str, list[str]]:
    """A saved ``terms`` or ``skills`` edit (id -> strings); anything else is ignored."""
    if not isinstance(value, dict):
        return {}
    return {
        k: [i for i in v if isinstance(i, str)] for k, v in value.items() if isinstance(k, str) and isinstance(v, list)
    }


def _job(body: JobBody, request: Request, posting: str = "") -> tuple[JobContext, dict, dict]:
    """The job and this application's own term and skill edits, which widen what an answer may name."""
    if body.application_id is None:
        return JobContext(body.company.strip(), body.role.strip(), posting), {}, {}
    try:
        record = _archive(request).get(body.application_id)
        details = _archive(request).details(body.application_id)
    except (ApplicationNotFound, ValueError) as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such application") from exc
    job = JobContext(record.company, record.role, details.posting or posting)
    return job, _edits(details.edits.get("terms")), _edits(details.edits.get("skills"))


def _draft_json(d: Draft, prepared: bool) -> dict:
    return {
        "id": d.id,
        "text": d.text,
        "evidence": list(d.evidence),
        "reason": d.reason,
        "saved_question": d.saved_question,
        "check": asdict(d.check),
        "prepared": prepared,
    }


@ext_router.post("/draft-answers")
def extension_draft_answers(body: DraftAnswersBody, request: Request) -> dict:
    """A fact-checked draft for each screening question; the AI sees the questions, the job and the experience.

    Questions the prep agent already answered for this job (see ``app.to_apply.answers``) get that
    answer, and the AI is asked only about the rest, if any."""
    resume = _profile(request)
    job, terms, skills = _job(body, request, body.posting)
    lexicon = default_lexicon()
    queue: JobQueue = request.app.state.queue
    queued = queue.find_for(application_id=body.application_id, page_url=body.page_url)
    saved = _answer_store(request).load().custom
    prepared = prepared_drafts(
        queued.prep if queued else None, body.questions, resume, lexicon, job, terms=terms, skills=skills, saved=saved
    )
    rest = tuple(q for q in body.questions if q.id not in prepared)
    model = str((queued.prep or {}).get("model") or "") if queued and prepared else ""
    drafted: dict[str, Draft] = {}
    if rest:
        rewriter = _required_rewriter(request)
        model = rewriter.model
        try:
            drafts = draft_answers(
                rest, resume, job, rewriter, lexicon, terms=terms, skills=skills,
                saved=saved,
            )  # fmt: skip
        except RewriterTimeout as exc:
            raise HTTPException(status.HTTP_504_GATEWAY_TIMEOUT, "the AI took too long to answer") from exc
        except RewriterError as exc:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from exc
        drafted = {d.id: d for d in drafts}
    return {
        "model": model,
        "used_posting": bool(job.posting),
        "prepared": len(prepared),
        "drafts": [
            _draft_json(prepared[q.id], True) if q.id in prepared else _draft_json(drafted[q.id], False)
            for q in body.questions
        ],
    }


@ext_router.post("/check-answer")
def extension_check_answer(body: CheckAnswerBody, request: Request) -> dict:
    """Fact-check an answer the user edited, against the experience its draft cited."""
    job, terms, skills = _job(body, request)
    check = check_passage(
        body.text, body.evidence, _profile(request), default_lexicon(),
        terms=terms, skills=skills, company=job.company, role=job.role, subject=ANSWER_SUBJECT,
    )  # fmt: skip
    return {"check": asdict(check)}


def _answer_store(request: Request) -> AnswerStore:
    return request.app.state.answers


class RemoveAnswerBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=300)


@ext_router.post("/answers/custom/remove")
def extension_remove_answer(body: RemoveAnswerBody, request: Request) -> dict:
    """Un-star a question: drop its saved answer (case and punctuation aside); a question not saved is left alone."""
    removed = False

    def drop(bank):  # noqa: ANN001, ANN202
        nonlocal removed
        bank, removed = remove_custom(bank, body.question)
        return bank

    bank = _answer_store(request).change(drop)
    return {"removed": removed, "count": len(bank.custom)}


@ext_router.post("/answers/custom")
def extension_keep_answer(body: CustomAnswer, request: Request) -> dict:
    """Keep a question and its answer in the answer bank, replacing the answer to the same question."""
    if not body.answer:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "the answer is empty")
    store = _answer_store(request)
    replaced = False

    def keep(bank):  # noqa: ANN001, ANN202
        nonlocal replaced
        bank, replaced = keep_custom(bank, body)
        return bank

    try:
        bank = store.change(keep)
    except BankFull as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    return {"replaced": replaced, "count": len(bank.custom)}
