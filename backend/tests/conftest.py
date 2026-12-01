"""Shared fixtures.

Committed tests use only the synthetic resume in tests/fixtures. Tests marked
`private` read the owner's real profile from private/ and are skipped when it
is absent, so personal data never needs to be committed.
"""

from __future__ import annotations

from app.latex.compile import locate_pdflatex
from pathlib import Path

import pytest

FIXTURES = Path(__file__).parent / "fixtures"
REPO_ROOT = Path(__file__).resolve().parents[2]
PRIVATE_HOME = REPO_ROOT / "private"

HAS_TEX = locate_pdflatex() is not None


def pytest_collection_modifyitems(config, items):
    skip_tex = pytest.mark.skip(reason="pdflatex not installed (deferred to M2)")
    for item in items:
        if "requires_tex" in item.keywords and not HAS_TEX:
            item.add_marker(skip_tex)


@pytest.fixture(scope="session")
def sample_tex() -> str:
    return (FIXTURES / "sample_resume.tex").read_text(encoding="utf-8")


@pytest.fixture
def home(tmp_path: Path) -> Path:
    """An empty, isolated TAILOR_HOME for each test."""
    path = tmp_path / "home"
    path.mkdir()
    return path


@pytest.fixture(scope="session")
def private_home() -> Path:
    source = PRIVATE_HOME / "profile" / "source" / "original.tex"
    resume = PRIVATE_HOME / "profile" / "resume.yml"
    if not (source.exists() and resume.exists()):
        pytest.skip("owner's private profile not present")
    return PRIVATE_HOME
