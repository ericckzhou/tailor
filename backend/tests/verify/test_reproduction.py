from helpers.pdf import make_pdf

from app.latex.importer import import_resume
from app.latex.normalize import normalize_tex
from app.verify.reproduction import verify_reproduction


def _resume(tex: str):
    return import_resume(tex, approved_at="2026-11-30")


def _fake_compiler(tex: str) -> bytes:
    """Stands in for pdflatex: the PDF depends only on the normalized source."""
    norm = normalize_tex(tex)
    return make_pdf([norm[i : i + 90] for i in range(0, min(len(norm), 3000), 90)])


def test_without_compiler_pdf_checks_are_skipped_not_passed(sample_tex: str) -> None:
    report = verify_reproduction(sample_tex, _resume(sample_tex), compiler=None)
    assert report.checks["source"].status == "pass"
    assert report.checks["roundtrip"].status == "pass"
    for name in ("pdf_text", "visual", "links", "fonts", "pages"):
        assert report.checks[name].status == "skipped"
    assert report.overall == "incomplete"


def test_with_compiler_all_checks_pass(sample_tex: str) -> None:
    report = verify_reproduction(sample_tex, _resume(sample_tex), compiler=_fake_compiler)
    assert {name: c.status for name, c in report.checks.items()} == {
        "source": "pass",
        "roundtrip": "pass",
        "pages": "pass",
        "pdf_text": "pass",
        "visual": "pass",
        "links": "pass",
        "fonts": "pass",
    }
    assert report.overall == "pass"


def test_modified_profile_fails_source_with_location(sample_tex: str) -> None:
    resume = _resume(sample_tex)
    header = resume.header.model_copy(update={"location": "Elsewhere"})
    report = verify_reproduction(sample_tex, resume.model_copy(update={"header": header}), compiler=None)
    assert report.checks["source"].status == "fail"
    assert "Elsewhere" in report.checks["source"].detail
    assert report.overall == "fail"


def test_compiler_error_is_reported_as_failure(sample_tex: str) -> None:
    def broken(_: str) -> bytes:
        raise RuntimeError("pdflatex exploded")

    report = verify_reproduction(sample_tex, _resume(sample_tex), compiler=broken)
    assert report.checks["pdf_text"].status == "fail"
    assert "pdflatex exploded" in report.checks["pdf_text"].detail
    assert report.overall == "fail"


def test_report_serializes(sample_tex: str) -> None:
    data = verify_reproduction(sample_tex, _resume(sample_tex), compiler=None).to_dict()
    assert data["overall"] == "incomplete"
    assert data["checks"]["source"]["status"] == "pass"
