"""Extension API.

``ui_router`` serves the app's own pages: pair or disconnect the extension, and
read a posting it captured. ``ext_router`` (``/api/ext/...``) serves only the
extension; the request guard lets a call in there only with the paired token,
and never with the UI's own header alone.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app import __version__
from app.answers.router import answers_payload
from app.answers.store import AnswerStore
from app.export.archive import ApplicationArchive, ApplicationNotFound, ApplicationRecord, JobUrl
from app.export.matching import find_earlier, normalize_url
from app.export.router import application_letter_pdf, application_pdf
from app.extension.captures import Capture, CaptureBox
from app.extension.match import MatchRequest, match_fields
from app.extension.pairing import PairingStore
from app.rewrite.provider import RewriterError, RewriterTimeout
from app.rewrite.router import _required_rewriter
from app.tailor.posting import MAX_POSTING_CHARS

__all__ = ["EXTENSION_PREFIX", "ext_router", "ui_router"]

EXTENSION_PREFIX = "/api/ext"
MAX_RECENT = 15

ui_router = APIRouter(tags=["extension"])
ext_router = APIRouter(prefix=EXTENSION_PREFIX, tags=["extension"])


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
    """Every answer to fill: the saved ones, with the resume header filling the gaps."""
    payload = answers_payload(request)
    merged = {**payload["from_resume"], **payload["answers"]}
    return {"fields": payload["fields"], "answers": merged, "custom": payload["custom"]}


@ext_router.post("/postings", status_code=status.HTTP_201_CREATED)
def capture_posting(body: CaptureBody, request: Request) -> dict:
    """Keep a posting read off the current page until the Tailor tab picks it up."""
    capture = Capture(url=body.url, title=body.title.strip(), company=body.company.strip(), text=body.text)
    key = _captures(request).add(capture)
    return {"id": key, "path": f"/#tailor/capture/{key}"}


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


@ext_router.post("/match-fields")
def extension_match_fields(body: MatchRequest, request: Request) -> dict:
    """Which saved answer each leftover field asks for; the AI is shown labels, never answers."""
    rewriter = _required_rewriter(request)
    store: AnswerStore = request.app.state.answers
    try:
        matches = match_fields(rewriter, body, store.load())
    except RewriterTimeout as exc:
        raise HTTPException(status.HTTP_504_GATEWAY_TIMEOUT, "the AI took too long to answer") from exc
    except RewriterError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from exc
    return {"matches": matches}

