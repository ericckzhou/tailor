"""Rewrite API: AI-suggested wordings for one bullet or a whole tailored resume. Never writes anything."""

from __future__ import annotations

from dataclasses import asdict

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field

from app.lexicon import default_lexicon
from app.models.resume import ID_PATTERN
from app.profile.store import ProfileStore
from app.profile.variants import BulletNotFound, find_bullet
from app.rewrite.choice import AiChoice, Choice, ChoiceUnavailable
from app.rewrite.provider import Rewriter, RewriterError
from app.rewrite.resume import reword_resume
from app.rewrite.service import MAX_SUGGESTIONS, suggest_rewrites
from app.tailor.job import guess_job
from app.tailor.plan import TailorOptions, tailor
from app.tailor.posting import MAX_POSTING_CHARS, analyze_posting

__all__ = ["router"]

router = APIRouter(prefix="/api/rewrite", tags=["rewrite"])


class SuggestBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bullet_id: str = Field(pattern=ID_PATTERN, max_length=200)
    posting: str | None = Field(default=None, min_length=1, max_length=MAX_POSTING_CHARS)
    count: int = Field(default=3, ge=1, le=MAX_SUGGESTIONS)


class ResumeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    posting: str = Field(min_length=1, max_length=MAX_POSTING_CHARS)
    options: TailorOptions = TailorOptions()


class ProviderBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: Choice


_AI_OFF = "AI rewording is off: choose Claude or a local model in the top right"


def _ai(request: Request) -> AiChoice:
    return request.app.state.ai


def _rewriter(request: Request) -> Rewriter | None:
    return _ai(request).current()


def _required_rewriter(request: Request) -> Rewriter:
    rewriter = _rewriter(request)
    if rewriter is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, _AI_OFF)
    return rewriter


@router.get("/status")
def rewrite_status(request: Request) -> dict:
    """Which AI rewords now, and whether Claude and the local model are each usable."""
    return _ai(request).status()


@router.put("/provider")
def choose_provider(body: ProviderBody, request: Request) -> dict:
    """Switch rewording between Claude and the local model; saved for the next start."""
    try:
        _ai(request).select(body.provider)
    except ChoiceUnavailable as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc
    return _ai(request).status()


@router.post("/suggest")
def suggest(body: SuggestBody, request: Request) -> dict:
    rewriter = _required_rewriter(request)
    store: ProfileStore = request.app.state.store
    resume = store.load()
    if resume is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no profile has been imported")
    try:
        bullet = find_bullet(resume, body.bullet_id)
    except BulletNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such bullet") from exc
    lexicon = default_lexicon()
    posting = analyze_posting(body.posting, lexicon) if body.posting else None
    try:
        suggestions = suggest_rewrites(bullet, posting, rewriter, lexicon, count=body.count)
    except RewriterError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from exc
    return {"bullet_id": bullet.id, "model": rewriter.model, "suggestions": [asdict(s) for s in suggestions]}


@router.post("/resume")
def reword_tailored_resume(body: ResumeBody, request: Request) -> dict:
    """The chosen AI's rewording of every bullet the posting's tailoring keeps, each fact-checked."""
    rewriter = _required_rewriter(request)
    store: ProfileStore = request.app.state.store
    resume = store.load()
    if resume is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no profile has been imported")
    lexicon = default_lexicon()
    result = tailor(resume, body.posting, lexicon, body.options)
    bullets = tuple(result.resume.all_bullets())
    try:
        rewordings = reword_resume(bullets, result.posting, guess_job(body.posting).role, rewriter, lexicon)
    except RewriterError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from exc
    return {"model": rewriter.model, "rewordings": [asdict(r) for r in rewordings]}
