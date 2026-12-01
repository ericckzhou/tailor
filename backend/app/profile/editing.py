"""Profile editing API: manage the wordings of a bullet.

Every change carries the ``profile_version`` the UI last saw; a stale one is
refused with 409 so two tabs cannot silently overwrite each other.
"""

from __future__ import annotations

from dataclasses import asdict
from datetime import date
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Request, status
from pydantic import BaseModel, ConfigDict, Field

from app.lexicon import Lexicon, default_lexicon
from app.latex.render import section_order
from app.models.resume import ID_PATTERN, Bullet, CustomSection, Education, Experience, Resume, custom_ref
from app.profile.store import ProfileConflict, ProfileMissing, ProfileStore, profile_version
from app.profile.variants import (
    MAX_WORDING_CHARS,
    BulletNotFound,
    VariantNotFound,
    WordingError,
    WordingRejected,
    add_variant,
    find_bullet,
    normalize_wording,
    remove_variant,
    set_preferred,
    set_retired,
)
from app.tailor.factcheck import check_wording

__all__ = ["bank_view", "bullet_view", "router"]

router = APIRouter(prefix="/api/profile/bullets", tags=["profile"])

BulletId = Annotated[str, Path(pattern=ID_PATTERN, max_length=200)]
VariantId = Annotated[str, Path(pattern=ID_PATTERN, max_length=50)]
Version = Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")]


class WordingBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=MAX_WORDING_CHARS * 2)


class AddVariantBody(WordingBody):
    profile_version: Version


class VersionBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    profile_version: Version


class RetireBody(VersionBody):
    retired: bool


class PreferredBody(VersionBody):
    variant_id: Annotated[str, Field(pattern=ID_PATTERN, max_length=50)] | None


def bullet_view(bullet: Bullet, lexicon: Lexicon) -> dict:
    """A bullet with every wording and whether tailoring may use it."""
    primary = bullet.variants[0]
    variants = []
    for variant in bullet.variants:
        violations = check_wording(bullet, variant.text, lexicon)
        variants.append(
            {
                "id": variant.id,
                "text": variant.text,
                "approved": variant.is_approved,
                "approved_by": variant.approval.by if variant.approval else None,
                "violations": [asdict(v) for v in violations],
            }
        )
    return {
        "id": bullet.id,
        "text": primary.text,
        "approved": primary.is_approved,
        "retired": bullet.retired,
        "preferred": bullet.preferred,
        "tags": list(bullet.tags),
        "claims": [claim.model_dump(mode="json") for claim in bullet.claims],
        "variant_count": len(bullet.variants),
        "variants": variants,
    }


def _entry_view(entry, lexicon: Lexicon) -> dict:
    common = {
        "id": entry.id,
        "dates": entry.dates.model_dump(mode="json") if entry.dates else None,
        "dates_text": entry.dates_text,
        "bullets": [bullet_view(b, lexicon) for b in entry.bullets],
    }
    if isinstance(entry, Experience):
        return {**common, "kind": "experience", "title": entry.title, "org": entry.company,
                "location": entry.location, "url": None, "tech": []}
    return {**common, "kind": "project", "title": entry.name, "org": None,
            "location": None, "url": entry.url, "tech": list(entry.tech)}


def _dates_view(entry) -> dict:
    return {"dates": entry.dates.model_dump(mode="json") if entry.dates else None, "dates_text": entry.dates_text}


def _education_view(entry: Education) -> dict:
    return {"id": entry.id, "school": entry.school, "degree": entry.degree, "location": entry.location,
            **_dates_view(entry), "details": list(entry.details)}


def _custom_view(section: CustomSection) -> dict:
    entries = [
        {"id": e.id, "heading": e.heading, "subheading": e.subheading, "location": e.location,
         **_dates_view(e), "lines": list(e.lines)}
        for e in section.entries
    ]
    return {"id": section.id, "title": section.title, "entries": entries}


def _section_list(resume: Resume) -> list[dict]:
    """Every section in display order, with its title: what the order editor shows."""
    custom = {custom_ref(s.id): s.title for s in resume.custom}
    return [
        {"ref": ref, "title": custom.get(ref) or getattr(resume.sections, ref), "custom": ref in custom}
        for ref in section_order(resume)
    ]


def bank_view(resume: Resume) -> dict:
    """Every experience and project with its bullets, and the skills: the bank tailoring picks from.

    Education and custom sections ride along for editing; tailoring never picks from them.
    """
    lexicon = default_lexicon()
    entries = [_entry_view(e, lexicon) for e in (*resume.experience, *resume.projects)]
    skills = [{"id": c.id, "label": c.label, "items": list(c.items)} for c in resume.skills]
    return {
        "profile_version": profile_version(resume),
        "entries": entries,
        "skills": skills,
        "education": [_education_view(e) for e in resume.education],
        "custom": [_custom_view(s) for s in resume.custom],
        "sections": _section_list(resume),
    }


def _store(request: Request) -> ProfileStore:
    return request.app.state.store


def _load(request: Request) -> Resume:
    resume = _store(request).load()
    if resume is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no profile has been imported")
    return resume


def _bullet_or_404(resume: Resume, bullet_id: str) -> Bullet:
    try:
        return find_bullet(resume, bullet_id)
    except BulletNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such bullet") from exc


def _apply(request: Request, version: str, change) -> Resume:
    try:
        return _store(request).update(change, expected_version=version)
    except ProfileMissing as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, str(exc)) from exc
    except ProfileConflict as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    except (BulletNotFound, VariantNotFound) as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"not found: {exc}") from exc
    except WordingRejected as exc:
        detail = {"message": "the wording states facts this bullet does not claim",
                  "violations": [asdict(v) for v in exc.violations]}
        raise HTTPException(422, detail) from exc
    except WordingError as exc:
        raise HTTPException(422, str(exc)) from exc


def _result(resume: Resume, bullet_id: str) -> dict:
    return {
        "profile_version": profile_version(resume),
        "bullet": bullet_view(find_bullet(resume, bullet_id), default_lexicon()),
    }


@router.get("/{bullet_id}")
def get_bullet(bullet_id: BulletId, request: Request) -> dict:
    resume = _load(request)
    _bullet_or_404(resume, bullet_id)
    return _result(resume, bullet_id)


@router.post("/{bullet_id}/variants/check")
def check_variant(bullet_id: BulletId, body: WordingBody, request: Request) -> dict:
    """Dry run: would this wording be accepted? Nothing is saved."""
    bullet = _bullet_or_404(_load(request), bullet_id)
    try:
        text = normalize_wording(body.text)
    except WordingError as exc:
        return {"ok": False, "text": body.text, "error": str(exc), "violations": []}
    violations = check_wording(bullet, text, default_lexicon())
    return {"ok": not violations, "text": text, "error": None, "violations": [asdict(v) for v in violations]}


@router.post("/{bullet_id}/variants", status_code=status.HTTP_201_CREATED)
def create_variant(bullet_id: BulletId, body: AddVariantBody, request: Request) -> dict:
    added: list[str] = []

    def change(resume: Resume) -> Resume:
        updated, variant = add_variant(resume, bullet_id, body.text, on=date.today(), lexicon=default_lexicon())
        added.append(variant.id)
        return updated

    resume = _apply(request, body.profile_version, change)
    return {**_result(resume, bullet_id), "variant_id": added[0]}


@router.post("/{bullet_id}/variants/{variant_id}/remove")
def delete_variant(bullet_id: BulletId, variant_id: VariantId, body: VersionBody, request: Request) -> dict:
    resume = _apply(request, body.profile_version, lambda r: remove_variant(r, bullet_id, variant_id))
    return _result(resume, bullet_id)


@router.post("/{bullet_id}/preferred")
def prefer_variant(bullet_id: BulletId, body: PreferredBody, request: Request) -> dict:
    """Set the wording tailoring uses by default for this bullet, or clear it (``variant_id: null``)."""
    resume = _apply(request, body.profile_version, lambda r: set_preferred(r, bullet_id, body.variant_id))
    return _result(resume, bullet_id)


@router.post("/{bullet_id}/retire")
def retire_bullet(bullet_id: BulletId, body: RetireBody, request: Request) -> dict:
    resume = _apply(request, body.profile_version, lambda r: set_retired(r, bullet_id, body.retired))
    return _result(resume, bullet_id)
