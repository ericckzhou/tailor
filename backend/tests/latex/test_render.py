from app.latex.importer import import_resume
from app.latex.normalize import normalize_tex
from app.latex.render import PREAMBLE, PdfMetadata, render_resume

APPROVED_AT = "2026-11-30"


def test_render_reproduces_sample_source(sample_tex: str) -> None:
    resume = import_resume(sample_tex, approved_at=APPROVED_AT)
    assert normalize_tex(render_resume(resume)) == normalize_tex(sample_tex)


def test_preamble_is_byte_identical_to_template_design(sample_tex: str) -> None:
    rendered = render_resume(import_resume(sample_tex, approved_at=APPROVED_AT))
    assert rendered.startswith(PREAMBLE)
    assert sample_tex.startswith(PREAMBLE)


def test_exported_pdf_opens_at_80_percent_not_fit_page(sample_tex: str) -> None:
    # hyperref defaults to pdfstartview=Fit, which makes viewers open the whole page (~64% in the pane).
    resume = import_resume(sample_tex, approved_at=APPROVED_AT)
    exported = render_resume(resume, pdf_meta=PdfMetadata(title="T", author="A"))
    assert "pdfstartview={XYZ null null 0.80}" in exported
    assert "pdfstartview" not in render_resume(resume)  # reproduction output stays byte-identical


def test_import_render_import_is_lossless(sample_tex: str) -> None:
    once = import_resume(sample_tex, approved_at=APPROVED_AT)
    twice = import_resume(render_resume(once), approved_at=APPROVED_AT)
    assert twice == once


def test_render_is_deterministic(sample_tex: str) -> None:
    resume = import_resume(sample_tex, approved_at=APPROVED_AT)
    assert render_resume(resume) == render_resume(resume)


def test_retired_bullets_are_not_rendered(sample_tex: str) -> None:
    resume = import_resume(sample_tex, approved_at=APPROVED_AT)
    exp = resume.experience[0]
    retired = exp.bullets[0].model_copy(update={"retired": True})
    exp2 = exp.model_copy(update={"bullets": (retired, exp.bullets[1])})
    resume2 = resume.model_copy(update={"experience": (exp2, *resume.experience[1:])})
    out = render_resume(resume2)
    assert "caching PostgreSQL" not in out
    assert "export tool" in out


def test_special_characters_are_escaped(sample_tex: str) -> None:
    resume = import_resume(sample_tex, approved_at=APPROVED_AT)
    out = render_resume(resume)
    assert r"C\#/ASP.NET" in out
    assert r"Q\&A" in out
    assert r"\textbf{35\%}" in out
    assert r"Frameworks \& APIs" in out
    assert "Hybrid -- Springfield, ON" in out


def test_phone_is_optional(sample_tex: str) -> None:
    resume = import_resume(sample_tex, approved_at=APPROVED_AT)
    no_phone = resume.model_copy(update={"header": resume.header.model_copy(update={"phone": None})})
    out = render_resume(no_phone)
    assert "(555)-010-0199" not in out
    assert "Springfield, ON, Canada $|$ \\href{mailto:alex@example.com}" in normalize_tex(out)
