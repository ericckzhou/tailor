"""Profile API: import a LaTeX resume and read it back."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, ConfigDict, Field

from app.export.naming import pdf_filename
from app.latex.importer import TexImportError, import_resume
from app.latex.render import render_resume
from app.models.experience import experience_months, months_to_years, undated
from app.models.resume import Resume
from app.profile.editing import bank_view
from app.profile.store import ProfileStore, profile_version

__all__ = ["router"]

MAX_TEX_CHARS = 500_000

router = APIRouter(prefix="/api/profile", tags=["profile"])


class ImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tex: str = Field(min_length=1, max_length=MAX_TEX_CHARS)
    overwrite: bool = False


def _store(request: Request) -> ProfileStore:
    return request.app.state.store


def _summary(resume: Resume) -> dict:
    return {
        "name": resume.header.name,
        "counts": {
            "experience": len(resume.experience),
            "projects": len(resume.projects),
            "bullets": len(resume.all_bullets()),
            "skill_categories": len(resume.skills),
        },
        # Work experience read from the Experience dates; overlapping jobs count once.
        "experience_years": months_to_years(experience_months(resume.experience)),
        # Jobs whose dates aren't known to the month, so they are not in experience_years.
        "experience_undated": undated(resume.experience),
    }


def _parse(tex: str) -> Resume:
    try:
        return import_resume(tex, approved_at=date.today().isoformat())
    except TexImportError as exc:
        raise HTTPException(422, str(exc)) from exc


def _require_profile(store: ProfileStore) -> Resume:
    resume = store.load()
    if resume is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no profile has been imported")
    return resume


@router.get("")
def get_profile(request: Request) -> dict:
    resume = _store(request).load()
    ai_import = request.app.state.extractor is not None
    if resume is None:
        return {"exists": False, "ai_import_available": ai_import}
    return {
        "exists": True,
        "ai_import_available": ai_import,
        "summary": _summary(resume),
        "profile_version": profile_version(resume),
        "pdf_filename": pdf_filename(" ".join(resume.header.name.split())),
    }


@router.post("/import/preview")
def preview_import(body: ImportRequest) -> dict:
    """Parse without writing anything."""
    return {"summary": _summary(_parse(body.tex))}


@router.post("/import", status_code=status.HTTP_201_CREATED)
def import_profile(body: ImportRequest, request: Request) -> dict:
    store = _store(request)
    if store.exists() and not body.overwrite:
        raise HTTPException(status.HTTP_409_CONFLICT, "a profile already exists; set overwrite to replace it")
    resume = _parse(body.tex)
    store.save_source(body.tex)
    store.save(resume)
    return {"summary": _summary(resume), "profile_version": profile_version(resume)}


@router.get("/rendered.tex", response_class=PlainTextResponse)
def rendered_tex(request: Request) -> str:
    return render_resume(_require_profile(_store(request)))


@router.get("/bullets")
def bullets(request: Request) -> dict:
    return bank_view(_require_profile(_store(request)))
