"""Export API: download the profile as a PDF, and archive one per application."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import FileResponse, Response

from app.export.archive import ApplicationArchive, ApplicationNotFound, ApplicationRequest, export_document
from app.latex.compile import CompileError
from app.models.resume import Resume
from app.profile.store import ProfileStore
from app.verify.reproduction import Compiler

__all__ = ["router"]

router = APIRouter(tags=["export"])


def _profile(request: Request) -> Resume:
    store: ProfileStore = request.app.state.store
    resume = store.load()
    if resume is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no profile has been imported")
    return resume


def _compiler(request: Request) -> Compiler:
    compiler = request.app.state.compiler
    if compiler is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "pdflatex is not installed or not on PATH")
    return compiler


def _archive(request: Request) -> ApplicationArchive:
    return request.app.state.applications


def _attachment(filename: str) -> dict[str, str]:
    # Filenames are ASCII [A-Za-z0-9-] by construction, so no quoting is needed.
    return {"content-disposition": f'attachment; filename="{filename}"'}


@router.get("/api/profile/resume.pdf")
def profile_pdf(request: Request) -> Response:
    doc = export_document(_profile(request))
    compiler = _compiler(request)
    try:
        pdf = compiler(doc.tex)
    except CompileError as exc:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, str(exc)) from exc
    return Response(pdf, media_type="application/pdf", headers=_attachment(doc.filename))


@router.post("/api/applications", status_code=status.HTTP_201_CREATED)
def create_application(body: ApplicationRequest, request: Request) -> dict:
    resume = _profile(request)
    compiler = _compiler(request)
    try:
        record = _archive(request).create(resume, body, compiler)
    except CompileError as exc:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, str(exc)) from exc
    return record.model_dump()


@router.get("/api/applications")
def list_applications(request: Request) -> dict:
    return {"applications": [r.model_dump() for r in _archive(request).list()]}


@router.get("/api/applications/{application_id}/resume.pdf")
def application_pdf(application_id: str, request: Request) -> FileResponse:
    try:
        path = _archive(request).pdf_path(application_id)
    except ApplicationNotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no such application") from exc
    return FileResponse(path, media_type="application/pdf", headers=_attachment(path.name))
