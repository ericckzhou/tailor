"""Preferences API: read and change what the Settings tab shows."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Request

from app.export.archive import ApplicationArchive
from app.preferences.store import Preferences, PreferencesStore

__all__ = ["apply_auto_reject", "router"]

router = APIRouter(prefix="/api/preferences", tags=["preferences"])


def _store(request: Request) -> PreferencesStore:
    return request.app.state.preferences


def apply_auto_reject(request: Request) -> None:
    """Mark stale applications rejected, if the user turned that on."""
    days = _store(request).load().auto_reject_days
    if days is not None:
        archive: ApplicationArchive = request.app.state.applications
        archive.expire(days, today=date.today())


@router.get("")
def get_preferences(request: Request) -> dict:
    return _store(request).load().model_dump()


@router.put("")
def put_preferences(body: Preferences, request: Request) -> dict:
    saved = _store(request).save(body)
    apply_auto_reject(request)
    return saved.model_dump()
