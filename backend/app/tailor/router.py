"""Tailoring API: preview how the profile would be tailored to a posting."""

from __future__ import annotations

import json
from dataclasses import asdict

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

from app.export.fit import tailor_to_fit
from app.latex.compile import CompileError
from app.lexicon import default_lexicon
from app.models.resume import Resume
from app.profile.store import ProfileStore, profile_version
from app.tailor.compensation import format_compensation, guess_compensation
from app.tailor.job import guess_job
from app.tailor.plan import TailorOptions, TailorResult, tailor
from app.tailor.posting import MAX_POSTING_CHARS
from app.tailor.rewordings import AddedTerms, Rewordings, WordingChoices
from app.tailor.skill_edits import SkillEdits

__all__ = ["router"]

router = APIRouter(prefix="/api/tailor", tags=["tailor"])


class PreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    posting: str = Field(min_length=1, max_length=MAX_POSTING_CHARS)
    options: TailorOptions = TailorOptions()
    rewordings: Rewordings = {}
    skills: SkillEdits = {}
    wordings: WordingChoices = {}
    terms: AddedTerms = {}


class PdfRequest(PreviewRequest):
    fit_one_page: bool = False


def _entries(result: TailorResult, profile: Resume) -> list[dict]:
    """Each entry's bullets as shown, with the saved wordings the user may pick from, in profile order."""
    saved = {b.id: b for b in profile.all_bullets()}
    rejected = {(r.bullet_id, r.variant_id) for r in result.report.rejected_variants}

    def wordings(bullet_id: str) -> list[dict]:
        bullet = saved[bullet_id]
        return [
            {"id": v.id, "text": v.text, "default": v.id == bullet.preferred}
            for v in bullet.variants
            if v.is_approved and (bullet_id, v.id) not in rejected
        ]

    def bullets(entry) -> list[dict]:
        return [
            {"id": b.id, "variant_id": b.variants[0].id, "text": b.variants[0].text, "wordings": wordings(b.id)}
            for b in entry.bullets
        ]

    resume = result.resume

    return [
        {"id": e.id, "kind": "experience", "title": e.title, "org": e.company, "bullets": bullets(e)}
        for e in resume.experience
    ] + [{"id": p.id, "kind": "project", "title": p.name, "org": None, "bullets": bullets(p)} for p in resume.projects]


def _profile(request: Request) -> Resume:
    store: ProfileStore = request.app.state.store
    resume = store.load()
    if resume is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no profile has been imported")
    return resume


@router.post("/preview")
def preview(body: PreviewRequest, request: Request) -> dict:
    """The tailored content and its match report.

    With ``rewordings``, ``baseline_coverage`` is the coverage the same limits
    and skills give with the user's saved wordings, so the two can be compared.
    """
    resume = _profile(request)
    lexicon = default_lexicon()
    result = tailor(
        resume, body.posting, lexicon, body.options,
        rewordings=body.rewordings, skills=body.skills, wordings=body.wordings, terms=body.terms,
    )  # fmt: skip
    baseline = (
        tailor(resume, body.posting, lexicon, body.options, skills=body.skills, wordings=body.wordings).report.coverage
        if body.rewordings
        else None
    )
    return {
        "profile_version": profile_version(resume),
        "entries": _entries(result, resume),
        "skills": [{"id": c.id, "label": c.label, "items": list(c.items)} for c in result.resume.skills],
        "report": asdict(result.report),
        "baseline_coverage": baseline,
        "job": {**asdict(guess_job(body.posting)), "compensation": _pay_text(body.posting)},
    }


def _pay_text(posting: str) -> str | None:
    pay = guess_compensation(posting)
    return None if pay is None else format_compensation(pay)


@router.post("/pdf")
def preview_pdf(body: PdfRequest, request: Request) -> Response:
    """The tailored PDF, with its page count in ``X-Tailor-Pages``.

    With ``fit_one_page`` the least relevant content is dropped until it fits
    one page; ``X-Tailor-Options`` holds the limits that were used.
    """
    resume = _profile(request)
    compiler = request.app.state.compiler
    if compiler is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "pdflatex is not installed or not on PATH")
    max_pages = 1 if body.fit_one_page else 10_000
    try:
        fit = tailor_to_fit(
            resume, body.posting, default_lexicon(), body.options, compiler,
            max_pages=max_pages, rewordings=body.rewordings, skills=body.skills, wordings=body.wordings,
            terms=body.terms,
        )  # fmt: skip
    except CompileError as exc:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, str(exc)) from exc
    headers = {
        "x-tailor-pages": str(fit.pages),
        "x-tailor-fits": "true" if fit.pages <= 1 else "false",
        "x-tailor-options": json.dumps(fit.options.model_dump(), separators=(",", ":")),
        "content-disposition": "inline",
    }
    return Response(fit.pdf, media_type="application/pdf", headers=headers)
