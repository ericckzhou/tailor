"""Real pdflatex tests. Skipped (not passed) until TeX is installed in M2."""

from pathlib import Path

import pytest

from app.latex.compile import CompileError, compile_tex
from app.verify.pdf_compare import compare_pdfs, pdf_facts

pytestmark = pytest.mark.requires_tex


def test_sample_compiles_to_one_page(sample_tex: str) -> None:
    pdf = compile_tex(sample_tex)
    assert pdf.startswith(b"%PDF")
    assert pdf_facts(pdf).page_count == 1


def test_repeat_build_is_byte_identical(sample_tex: str) -> None:
    assert compile_tex(sample_tex) == compile_tex(sample_tex)


def test_repeat_build_is_visually_identical(sample_tex: str) -> None:
    assert compare_pdfs(compile_tex(sample_tex), compile_tex(sample_tex)).ok


def test_shell_escape_is_disabled(tmp_path: Path) -> None:
    marker = tmp_path / "pwned.txt"
    tex = (
        "\\documentclass{article}\\begin{document}"
        f"\\immediate\\write18{{echo x > \"{marker.as_posix()}\"}}hi"
        "\\end{document}"
    )
    try:
        compile_tex(tex)
    except CompileError:
        pass
    assert not marker.exists()


def test_errors_raise_compile_error() -> None:
    with pytest.raises(CompileError):
        compile_tex("\\documentclass{article}\\begin{document}\\undefinedcommand\\end{document}")
