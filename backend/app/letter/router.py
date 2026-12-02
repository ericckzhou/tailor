"""Cover letter API: draft one with the AI, check an edited one, preview its PDF. Never saves anything;
a letter is saved with its application (``POST /api/applications`` with ``cover_letter``)."""

from __future__ import annotations

from dataclasses import asdict
from datetime import date
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

from app.export.archive import Label
from app.export.naming import letter_filename
from app.latex.compile import CompileError
from app.letter.check import ParagraphCheck, check_letter
from app.letter.draft import MAX_INSTRUCTION_CHARS, draft_letter
from app.letter.model import CoverLetter
from app.letter.render import letter_document
from app.lexicon import default_lexicon
from app.models.resume import Resume
from app.profile.store import ProfileStore
from app.rewrite.provider import RewriterError
from app.rewrite.router import _required_rewriter
from app.tailor.plan import tailor
from app.tailor.rewordings import AddedTerms
from app.tailor.router import PreviewRequest
from app.tailor.skill_edits import SkillEdits

__all__ = ["router"]

router = APIRouter(prefix="/api/letter", tags=["letter"])


class DraftBody(PreviewRequest):
    """The tailored page (as for a preview) and the job; ``send_posting`` must be true:
    the user agreed to let the AI read the posting."""

    company: Label
    role: Label
    send_posting: Literal[True]
    instruction: str = Field(default="", max_length=MAX_INSTRUCTION_CHARS)


class CheckBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    letter: CoverLetter
    company: str = Field(default="", max_length=200)
    role: str = Field(default="", max_length=200)
    terms: AddedTerms = {}
    skills: SkillEdits = {}


class PdfBody(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    letter: CoverLetter
    company: Label
    on: date = Field(default_factory=date.today, alias="date")


def _profile(request: Request) -> Resume:
    store: ProfileStore = request.app.state.store
    resume = store.load()
    if resume is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no profile has been imported")
    return resume


def _checks(checks: tuple[ParagraphCheck, ...]) -> list[dict]:
    return [asdict(c) for c in checks]


@router.post("/draft")
def draft(body: DraftBody, request: Request) -> dict:
    """A letter for the page tailored with ``body``'s edits, each paragraph fact-checked."""
    rewriter = _required_rewriter(request)
    resume = _profile(request)
    lexicon = default_lexicon()
    result = tailor(
        resume, body.posting, lexicon, body.options,
        rewordings=body.rewordings, skills=body.skills, wordings=body.wordings, terms=body.terms,
        arrangement=body.arrangement,
    )  # fmt: skip
    try:
        letter, checks = draft_letter(
            result, resume, body.posting, body.company, body.role, rewriter, lexicon,
            instruction=body.instruction, terms=body.terms, skills=body.skills,
        )  # fmt: skip
    except RewriterError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from exc
    return {
        "model": rewriter.model,
        "letter": letter.model_dump(mode="json"),
        "checks": _checks(checks),
        "filename": letter_filename(resume.header.name, body.company),  # what Save PDF suggests
    }


@router.post("/check")
def check(body: CheckBody, request: Request) -> dict:
    """Fact-check each paragraph of an edited letter."""
    checks = check_letter(
        body.letter, _profile(request), default_lexicon(),
        terms=body.terms, skills=body.skills, company=body.company, role=body.role,
    )  # fmt: skip
    return {"checks": _checks(checks)}


@router.post("/pdf")
def pdf(body: PdfBody, request: Request) -> Response:
    """The letter as a PDF to save, named like the one saved with an application; not checked or archived."""
    compiler = request.app.state.compiler
    if compiler is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "pdflatex is not installed or not on PATH")
    doc = letter_document(_profile(request).header, body.letter, company=body.company, on=body.on)
    try:
        data = compiler(doc.tex)
    except CompileError as exc:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, str(exc)) from exc
    headers = {"content-disposition": f'attachment; filename="{doc.filename}"'}  # ASCII [A-Za-z0-9-] by construction
    return Response(data, media_type="application/pdf", headers=headers)
