"""Status suggestions on the Applications tab: list them, accept one, dismiss one.

There is no route that adds a suggestion: only pal adds them, through ``tailor-mcp``.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, status

from app.export.archive import ApplicationNotFound
from app.suggestions.store import StatusSuggestions, SuggestionNotFound, SuggestionStale

__all__ = ["router"]

router = APIRouter(prefix="/api/suggestions", tags=["suggestions"])


def _suggestions(request: Request) -> StatusSuggestions:
    return StatusSuggestions(request.app.state.applications)


@router.get("")
def list_suggestions(request: Request) -> dict:
    return {"suggestions": [s.model_dump() for s in _suggestions(request).pending()]}


@router.post("/{suggestion_id}/accept")
def accept_suggestion(suggestion_id: int, request: Request) -> dict:
    try:
        return _suggestions(request).accept(suggestion_id).model_dump()
    except (SuggestionNotFound, ApplicationNotFound) as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such suggestion") from exc
    except SuggestionStale as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc


@router.post("/{suggestion_id}/dismiss")
def dismiss_suggestion(suggestion_id: int, request: Request) -> dict:
    try:
        _suggestions(request).dismiss(suggestion_id)
    except SuggestionNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such suggestion") from exc
    return {"dismissed": suggestion_id}
