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
from collections.abc import Callable, Mapping
from pathlib import Path

__all__ = ["CompileError", "Compiler", "compile_tex", "find_compiler", "locate_pdflatex"]

Compiler = Callable[[str], bytes]
"""LaTeX source in, PDF bytes out."""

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


def _install_candidates(env: Mapping[str, str], texlive_root: Path) -> list[Path]:
    """Standard Windows install locations, for when PATH predates the install."""
    miktex_bin = Path("MiKTeX", "miktex", "bin", "x64", "pdflatex.exe")
    candidates = [
        Path(env[var]) / prefix / miktex_bin
        for var, prefix in (("LOCALAPPDATA", "Programs"), ("ProgramFiles", ""))
        if env.get(var)
    ]
    years = sorted((p for p in texlive_root.glob("[0-9][0-9][0-9][0-9]") if p.is_dir()), reverse=True)
    candidates += [year / "bin" / arch / "pdflatex.exe" for year in years for arch in ("windows", "win64", "win32")]
    return candidates


def locate_pdflatex(
    env: Mapping[str, str] | None = None,
    *,
    which: Callable[[str], str | None] = shutil.which,
    texlive_root: Path = Path("C:/texlive"),
) -> str | None:
    """pdflatex on PATH, else from a standard MiKTeX or TeX Live install."""
    found = which("pdflatex")
    if found:
        return found
    for candidate in _install_candidates(os.environ if env is None else env, texlive_root):
        if candidate.is_file():
            return str(candidate)
    return None


def compile_tex(tex: str, *, timeout: float = TIMEOUT_SECONDS) -> bytes:
    pdflatex = locate_pdflatex()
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
    return compile_tex if locate_pdflatex() else None
