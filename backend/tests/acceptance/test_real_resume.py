"""Acceptance tests against the owner's real resume.

Skipped when private/ is absent (e.g. a fresh clone), so no personal data is
committed. PDF-level checks additionally need pdflatex.
"""

from pathlib import Path

import pytest

from app.latex.compile import compile_tex
from app.profile.store import ProfileStore
from app.verify.reproduction import verify_reproduction

pytestmark = pytest.mark.private


def _load(private_home: Path):
    store = ProfileStore(private_home)
    return store.load_source(), store.load()


def test_real_resume_source_and_roundtrip(private_home: Path) -> None:
    source, resume = _load(private_home)
    report = verify_reproduction(source, resume, compiler=None)
    assert report.checks["source"].status == "pass", report.checks["source"].detail
    assert report.checks["roundtrip"].status == "pass", report.checks["roundtrip"].detail


@pytest.mark.requires_tex
def test_real_resume_pdf_is_identical(private_home: Path) -> None:
    source, resume = _load(private_home)
    report = verify_reproduction(source, resume, compiler=compile_tex)
    failing = {n: c.detail for n, c in report.checks.items() if c.status != "pass"}
    assert report.overall == "pass", failing
