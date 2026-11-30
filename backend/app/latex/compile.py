"""Compile LaTeX to PDF with pdflatex, locked down and reproducible.

* Shell escape is disabled and file access is restricted to the build
  directory (``openin_any``/``openout_any`` = paranoid).
* Timestamps and the PDF trailer ID are pinned so the same source always
  produces byte-identical output.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from collections.abc import Callable
from pathlib import Path

__all__ = ["CompileError", "compile_tex", "find_compiler"]

JOB = "resume"
TIMEOUT_SECONDS = 60
_LOG_TAIL = 2000


class CompileError(RuntimeError):
    """pdflatex is unavailable, failed, or timed out."""


def _env() -> dict[str, str]:
    env = dict(os.environ)
    env.update(
        {
            "SOURCE_DATE_EPOCH": "0",
            "FORCE_SOURCE_DATE": "1",
            "shell_escape": "f",
            "openin_any": "p",
            "openout_any": "p",
        }
    )
    return env


def compile_tex(tex: str, *, timeout: float = TIMEOUT_SECONDS) -> bytes:
    pdflatex = shutil.which("pdflatex")
    if pdflatex is None:
        raise CompileError("pdflatex is not installed or not on PATH")
    with tempfile.TemporaryDirectory(prefix="tailor-tex-") as tmp:
        build = Path(tmp)
        (build / f"{JOB}.tex").write_bytes(tex.encode("utf-8"))
        command = [
            pdflatex,
            "-no-shell-escape",
            "-interaction=nonstopmode",
            "-halt-on-error",
            "-file-line-error",
            f"-jobname={JOB}",
            # Empty trailer ID keeps repeat builds byte-identical.
            f"\\pdftrailerid{{}}\\input{{{JOB}.tex}}",
        ]
        try:
            result = subprocess.run(
                command, cwd=build, env=_env(), capture_output=True, timeout=timeout, check=False
            )
        except subprocess.TimeoutExpired as exc:
            raise CompileError(f"pdflatex timed out after {timeout:g}s") from exc
        pdf = build / f"{JOB}.pdf"
        if result.returncode != 0 or not pdf.exists():
            log_file = build / f"{JOB}.log"
            log = log_file.read_text(encoding="utf-8", errors="replace") if log_file.exists() else ""
            tail = (log or result.stdout.decode("utf-8", errors="replace"))[-_LOG_TAIL:]
            raise CompileError(f"pdflatex failed (exit {result.returncode}):\n{tail}")
        return pdf.read_bytes()


def find_compiler() -> Callable[[str], bytes] | None:
    """``compile_tex`` if pdflatex is available, else None."""
    return compile_tex if shutil.which("pdflatex") else None
