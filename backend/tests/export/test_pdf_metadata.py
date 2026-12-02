"""Real pdflatex build: the exported PDF carries the agreed title and author."""

import io

import pytest
from pypdf import PdfReader

from app.export.archive import ApplicationArchive, ApplicationRequest
from app.latex.compile import compile_tex
from app.latex.importer import import_resume

pytestmark = pytest.mark.requires_tex


def test_exported_pdf_metadata(home, sample_tex: str) -> None:
    resume = import_resume(sample_tex, approved_at="2026-11-30")
    request = ApplicationRequest(company="Acme", role="SWE")
    record = ApplicationArchive(home).create(resume, request, compile_tex)

    pdf = ApplicationArchive(home).pdf_path(record.id).read_bytes()
    info = PdfReader(io.BytesIO(pdf)).metadata
    assert info.title == "Alex Example – Resume"
    assert info.author == "Alex Example"


def test_metadata_with_accents_and_specials(home, sample_tex: str) -> None:
    resume = import_resume(sample_tex, approved_at="2026-11-30")
    header = resume.header.model_copy(update={"name": "José Müller & Co_ 100%"})
    resume = resume.model_copy(update={"header": header})
    record = ApplicationArchive(home).create(resume, ApplicationRequest(company="A", role="B"), compile_tex)

    pdf = ApplicationArchive(home).pdf_path(record.id)
    assert pdf.name == f"{record.id}.pdf"
    assert record.pdf_filename == "Jose-Muller-Co-100-Resume-A.pdf"  # the name downloads get
    info = PdfReader(io.BytesIO(pdf.read_bytes())).metadata
    assert info.title == "José Müller & Co_ 100% – Resume"
