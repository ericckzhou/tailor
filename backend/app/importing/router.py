"""AI-assisted import of resumes not written in Jake's template.

``extract`` sends the source to Anthropic (only once the user has confirmed
that) and returns a draft; ``check`` re-runs every check on an edited draft;
``approve`` re-runs them all again and saves only if the draft is ready.
Extract and check never write anything.
"""

from __future__ import annotations

import hashlib
import hmac
from datetime import date

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field

from app.importing.check import CheckResult, check_draft
from app.importing.draft import Draft, draft_sha256
from app.importing.extract import ExtractError, ExtractTimeout, extract_draft
from app.importing.pieces import split_pieces
from app.profile.router import MAX_TEX_CHARS
from app.profile.store import ProfileConflict, ProfileStore, profile_version

__all__ = ["router", "sign"]

MAX_IDS = 2_000

router = APIRouter(prefix="/api/profile/import", tags=["profile"])


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tex: str = Field(min_length=1, max_length=MAX_TEX_CHARS)


class ExtractBody(_Body):
    send_to_anthropic: bool = False


class CheckBody(_Body):
    draft: Draft
    excluded: list[str] = Field(default_factory=list, max_length=MAX_IDS)
    accepted: list[str] = Field(default_factory=list, max_length=MAX_IDS)


class ApproveBody(CheckBody):
    original_draft: Draft
    token: str = Field(min_length=64, max_length=64)
    expected_version: str | None = None
    replacing: bool = False


def sign(key: bytes, tex: str, draft: Draft) -> str:
    """Ties a draft to the source it was extracted from, so approve only accepts drafts this process issued."""
    message = f"{hashlib.sha256(tex.encode('utf-8')).hexdigest()}:{draft_sha256(draft)}"
    return hmac.new(key, message.encode("ascii"), hashlib.sha256).hexdigest()


def _check(body: CheckBody) -> CheckResult:
    return check_draft(
        body.tex, body.draft,
        approved_at=date.today().isoformat(),
        excluded=frozenset(body.excluded), accepted=frozenset(body.accepted),
    )  # fmt: skip


@router.post("/extract")
def extract(body: ExtractBody, request: Request) -> dict:
    if not body.send_to_anthropic:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "confirm that the source may be sent to Anthropic")
    extractor = request.app.state.extractor
    if extractor is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "AI import needs the Claude Code CLI, logged in")
    # Follow the Claude model picked in the top-right menu, if any.
    chosen = request.app.state.ai.model_override("claude")
    if chosen and callable(getattr(extractor, "with_model", None)):
        extractor = extractor.with_model(chosen)
    try:
        draft = extract_draft(extractor, body.tex, split_pieces(body.tex))
    except ExtractTimeout as exc:
        raise HTTPException(status.HTTP_504_GATEWAY_TIMEOUT, str(exc)) from exc
    except ExtractError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from exc
    result = check_draft(body.tex, draft, approved_at=date.today().isoformat())
    return {
        "draft": draft.model_dump(mode="json"),
        **result.to_json(),
        "token": sign(request.app.state.import_key, body.tex, draft),
    }


@router.post("/check")
def check(body: CheckBody) -> dict:
    return _check(body).to_json()


@router.post("/approve", status_code=status.HTTP_201_CREATED)
def approve(body: ApproveBody, request: Request) -> dict:
    expected = sign(request.app.state.import_key, body.tex, body.original_draft)
    if not hmac.compare_digest(expected, body.token):
        message = "this draft was not extracted from this source here; extract it again"
        raise HTTPException(status.HTTP_403_FORBIDDEN, message)
    if body.replacing != (body.expected_version is not None):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "replacing a profile needs its expected_version, and only then")
    result = _check(body)
    if not result.ready or result.resume is None:
        raise HTTPException(422, {"message": "the draft is not ready", **result.to_json()})
    store: ProfileStore = request.app.state.store
    try:
        store.replace(result.resume, body.tex, expected_version=body.expected_version)
    except ProfileConflict as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    return {"profile_version": profile_version(result.resume)}
