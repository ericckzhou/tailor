"""Answer bank API for the UI: read the form fields and saved answers, replace the answers."""

from __future__ import annotations

from dataclasses import asdict

from fastapi import APIRouter, Request

from app.answers.derived import resume_extras
from app.answers.model import FIELDS, AnswerBank, resume_defaults
from app.answers.store import AnswerStore
from app.profile.store import ProfileStore

__all__ = ["answers_payload", "router"]

router = APIRouter(prefix="/api/answers", tags=["answers"])


def _store(request: Request) -> AnswerStore:
    return request.app.state.answers


def answers_payload(request: Request) -> dict:
    """The known fields, the saved answers, and what the resume header would fill in for unset ones."""
    store: ProfileStore = request.app.state.store
    resume = store.load()
    bank = _store(request).load()
    return {
        "fields": [asdict(f) for f in FIELDS],
        **bank.model_dump(mode="json"),
        "from_resume": {**resume_defaults(resume.header), **resume_extras(resume)} if resume is not None else {},
    }


@router.get("")
def get_answers(request: Request) -> dict:
    return answers_payload(request)


@router.put("")
def put_answers(body: AnswerBank, request: Request) -> dict:
    _store(request).save(body)
    return answers_payload(request)
