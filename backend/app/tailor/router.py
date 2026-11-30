"""Tailoring API: preview how the profile would be tailored to a posting."""

from __future__ import annotations

from dataclasses import asdict

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field

from app.lexicon import default_lexicon
from app.models.resume import Resume
from app.profile.store import ProfileStore, profile_version
from app.tailor.plan import TailorOptions, tailor
from app.tailor.posting import MAX_POSTING_CHARS

__all__ = ["router"]

router = APIRouter(prefix="/api/tailor", tags=["tailor"])


class PreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    posting: str = Field(min_length=1, max_length=MAX_POSTING_CHARS)
    options: TailorOptions = TailorOptions()


def _entries(resume: Resume) -> list[dict]:
    def bullets(entry) -> list[dict]:
        return [{"id": b.id, "variant_id": b.variants[0].id, "text": b.variants[0].text} for b in entry.bullets]

    return [
        {"id": e.id, "kind": "experience", "title": e.title, "org": e.company, "bullets": bullets(e)}
        for e in resume.experience
    ] + [{"id": p.id, "kind": "project", "title": p.name, "org": None, "bullets": bullets(p)} for p in resume.projects]


@router.post("/preview")
def preview(body: PreviewRequest, request: Request) -> dict:
    store: ProfileStore = request.app.state.store
    resume = store.load()
    if resume is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no profile has been imported")
    result = tailor(resume, body.posting, default_lexicon(), body.options)
    return {
        "profile_version": profile_version(resume),
        "entries": _entries(result.resume),
        "skills": [{"id": c.id, "label": c.label, "items": list(c.items)} for c in result.resume.skills],
        "report": asdict(result.report),
    }
