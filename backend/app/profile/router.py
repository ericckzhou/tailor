"""Profile API: import a LaTeX resume, read it back, and verify reproduction."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, ConfigDict, Field

from app.latex.importer import TexImportError, import_resume
from app.latex.render import render_resume
from app.models.resume import Bullet, Resume
from app.profile.store import ProfileStore, profile_version
from app.verify.reproduction import Compiler, verify_reproduction

__all__ = ["router"]

MAX_TEX_CHARS = 500_000

router = APIRouter(prefix="/api/profile", tags=["profile"])


class ImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tex: str = Field(min_length=1, max_length=MAX_TEX_CHARS)
    overwrite: bool = False


def _store(request: Request) -> ProfileStore:
    return request.app.state.store


def _compiler(request: Request) -> Compiler | None:
    return request.app.state.compiler


def _summary(resume: Resume) -> dict:
    return {
        "name": resume.header.name,
        "counts": {
            "experience": len(resume.experience),
            "projects": len(resume.projects),
            "bullets": len(resume.all_bullets()),
            "skill_categories": len(resume.skills),
        },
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
    if resume is None:
        return {"exists": False}
    return {"exists": True, "summary": _summary(resume), "profile_version": profile_version(resume)}


@router.post("/import/preview")
def preview_import(body: ImportRequest, request: Request) -> dict:
    """Parse and verify without writing anything."""
    resume = _parse(body.tex)
    report = verify_reproduction(body.tex, resume, _compiler(request))
    return {"summary": _summary(resume), "reproduction": report.to_dict()}


@router.post("/import", status_code=status.HTTP_201_CREATED)
def import_profile(body: ImportRequest, request: Request) -> dict:
    store = _store(request)
    if store.exists() and not body.overwrite:
        raise HTTPException(status.HTTP_409_CONFLICT, "a profile already exists; set overwrite to replace it")
    resume = _parse(body.tex)
    report = verify_reproduction(body.tex, resume, _compiler(request))
    store.save_source(body.tex)
    store.save(resume)
    return {
        "summary": _summary(resume),
        "profile_version": profile_version(resume),
        "reproduction": report.to_dict(),
    }


@router.get("/rendered.tex", response_class=PlainTextResponse)
def rendered_tex(request: Request) -> str:
    return render_resume(_require_profile(_store(request)))


@router.get("/verify")
def verify(request: Request) -> dict:
    store = _store(request)
    resume = _require_profile(store)
    source = store.load_source()
    if source is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "the original LaTeX source is missing")
    return verify_reproduction(source, resume, _compiler(request)).to_dict()


def _bullet(bullet: Bullet) -> dict:
    variant = bullet.variants[0]
    return {
        "id": bullet.id,
        "text": variant.text,
        "approved": variant.is_approved,
        "retired": bullet.retired,
        "tags": list(bullet.tags),
        "claims": [claim.model_dump(mode="json") for claim in bullet.claims],
        "variant_count": len(bullet.variants),
    }


@router.get("/bullets")
def bullets(request: Request) -> dict:
    resume = _require_profile(_store(request))
    entries = [
        {"id": e.id, "kind": "experience", "title": e.title, "org": e.company, "bullets": [_bullet(b) for b in e.bullets]}
        for e in resume.experience
    ] + [
        {"id": p.id, "kind": "project", "title": p.name, "org": None, "bullets": [_bullet(b) for b in p.bullets]}
        for p in resume.projects
    ]
    return {"entries": entries}
