"""To-apply queue API: jobs waiting to be tailored and applied to.

A job is queued from its link (the posting is read from it, as on the Tailor tab), from
pasted posting text, or by the browser extension from the page the user is on. Saving
an application with ``queue_id`` marks the job applied (see ``app.export.router``).
"""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.export.archive import JobUrl
from app.tailor.fetch import FetchError, PostingFetcher
from app.tailor.job import guess_job
from app.tailor.posting import MAX_POSTING_CHARS
from app.to_apply.prep import PrepWorker
from app.to_apply.store import AlreadyQueued, JobQueue, QueueConflict, QueueItem, QueueNotFound

__all__ = ["queue_job", "router"]

router = APIRouter(prefix="/api/queue", tags=["queue"])


def _single_line(value: str | None) -> str | None:
    if value is not None and any(ord(c) < 32 or ord(c) == 127 for c in value):
        raise ValueError("must be a single line of text")
    return value or None


Name = Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=200), AfterValidator(_single_line)]
Posting = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_POSTING_CHARS)]


class AddBody(BaseModel):
    """A link, a posting, or both; a link alone is read for its posting."""

    model_config = ConfigDict(extra="forbid")

    job_url: JobUrl = None
    posting: Posting | None = None
    company: Name = None
    role: Name = None

    @model_validator(mode="after")
    def _something(self) -> "AddBody":
        if self.job_url is None and self.posting is None:
            raise ValueError("give the job's link or paste its posting")
        return self


class UpdateBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    job_url: JobUrl = None
    posting: Posting | None = None
    company: Name = None
    role: Name = None


class OutcomeBody(BaseModel):
    """What came of applying: ``applied`` isn't one; recording the application sets that."""

    model_config = ConfigDict(extra="forbid")

    outcome: Literal["blocked", "failed"]
    note: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=500), AfterValidator(_single_line)] = None

    @model_validator(mode="after")
    def _blocked_says_why(self) -> "OutcomeBody":
        if self.outcome == "blocked" and self.note is None:
            raise ValueError("say why the job is blocked")
        return self


def _queue(request: Request) -> JobQueue:
    return request.app.state.queue


def _found(request: Request, item_id: str) -> QueueItem:
    try:
        return _queue(request).get(item_id, readonly=request.state.principal == "agent")
    except QueueNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "that job is not in your queue") from exc


def _prep(request: Request) -> PrepWorker:
    return request.app.state.prep


def queue_job(
    request: Request, *, posting: str, company: str | None, role: str | None, job_url: str | None
) -> QueueItem:
    """Queue a job, guessing the company and role from the posting where they weren't given, and
    line it up for the prep agent. Raises 409 when a job with the same link is already waiting."""
    guess = guess_job(posting)
    try:
        item = _queue(request).add(
            posting=posting, company=company or guess.company, role=role or guess.role, job_url=job_url,
        )  # fmt: skip
    except AlreadyQueued as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    _prep(request).enqueue(item.id)
    return _queue(request).get(item.id)


def _agent_summary(item: QueueItem) -> dict:
    summary = item.summary()
    summary.pop("apply_note", None)
    if prep := summary["prep_summary"]:
        prep["notes"] = ["Preparation needs review."] if prep["notes"] else []
        prep["error"] = "Preparation failed." if prep["error"] else ""
    return summary


def _queue_response(request: Request, item: QueueItem, *, summary: bool = False) -> dict:
    if request.state.principal == "agent":
        return _agent_summary(item)
    return item.summary() if summary else item.model_dump()


@router.get("")
def list_queue(request: Request) -> dict:
    items = _queue(request).list(readonly=request.state.principal == "agent")
    return {"items": [_queue_response(request, item, summary=True) for item in items]}


@router.post("", status_code=status.HTTP_201_CREATED)
def add_to_queue(body: AddBody, request: Request) -> dict:
    """Queue a job. A link without a posting is read first; one that can't be read answers 422
    with the reason, and the user pastes the posting instead."""
    posting, company, role, job_url = body.posting, body.company, body.role, body.job_url
    if posting is None:
        fetcher: PostingFetcher = request.app.state.posting_fetcher
        try:
            fetched = fetcher.fetch(body.job_url or "")
        except FetchError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc
        posting = fetched.text[:MAX_POSTING_CHARS]
        company = company or fetched.company
        role = role or fetched.role
        job_url = fetched.url or job_url
    item = queue_job(request, posting=posting, company=company, role=role, job_url=job_url)
    return _queue_response(request, item)


@router.get("/{item_id}")
def read_queued(item_id: Annotated[str, Field(max_length=60)], request: Request) -> dict:
    return _queue_response(request, _found(request, item_id))


@router.put("/{item_id}")
def update_queued(item_id: Annotated[str, Field(max_length=60)], body: UpdateBody, request: Request) -> dict:
    """Change what was given; fields left out keep their value."""
    _found(request, item_id)
    changes = body.model_dump(exclude_unset=True)
    if changes.get("posting", "") is None:
        del changes["posting"]  # a job always keeps a posting
    try:
        item = _queue(request).update(item_id, changes)
    except QueueNotFound as exc:
        raise HTTPException(404, "that job is not in your queue") from exc
    except QueueConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    if "posting" in changes and not item.applied:
        _prep(request).enqueue(item_id)  # what was prepared was for the old posting
        item = _queue(request).get(item_id)
    return _queue_response(request, item)


@router.post("/{item_id}/prepare", status_code=status.HTTP_202_ACCEPTED)
def prepare_queued(item_id: Annotated[str, Field(max_length=60)], request: Request) -> dict:
    """Prepare the job again (after a failure, or with a newer resume or answers)."""
    item = _found(request, item_id)
    if item.applied:
        raise HTTPException(status.HTTP_409_CONFLICT, "this job was already applied to")
    _prep(request).enqueue(item_id)
    return _queue_response(request, _queue(request).get(item_id), summary=True)


@router.post("/{item_id}/outcome")
def set_queued_outcome(item_id: Annotated[str, Field(max_length=60)], body: OutcomeBody, request: Request) -> dict:
    """Record that applying was blocked (the posting is gone, a login wall) or failed."""
    _found(request, item_id)
    try:
        item = _queue(request).set_outcome(item_id, body.outcome, body.note)
    except QueueNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "that job is not in your queue") from exc
    except QueueConflict as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    return _queue_response(request, item, summary=True)


@router.post("/{item_id}/remove")
def remove_queued(item_id: Annotated[str, Field(max_length=60)], request: Request) -> dict:
    try:
        _queue(request).remove(item_id)
    except QueueNotFound as exc:
        raise HTTPException(404, "that job is not in your queue") from exc
    except QueueConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"removed": item_id}
