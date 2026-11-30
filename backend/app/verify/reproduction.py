"""Prove that a stored profile reproduces the user's original resume.

Two source-level checks always run. PDF-level checks need a LaTeX compiler;
without one they are reported as ``skipped`` (never as passed), and the
overall result is ``incomplete``.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

from app.latex.importer import TexImportError, import_resume
from app.latex.normalize import first_difference, normalize_tex
from app.latex.render import RenderError, render_resume
from app.models.resume import Resume
from app.verify.pdf_compare import compare_pdfs

__all__ = ["Check", "ReproductionReport", "verify_reproduction", "Compiler"]

Compiler = Callable[[str], bytes]
Status = Literal["pass", "fail", "skipped"]
PDF_CHECKS = ("pages", "pdf_text", "visual", "links", "fonts")
# Re-importing only checks the parse/render fixed point; the date is irrelevant.
_ROUNDTRIP_DATE = "2000-01-01"


@dataclass(frozen=True)
class Check:
    status: Status
    detail: str = ""


@dataclass(frozen=True)
class ReproductionReport:
    checks: dict[str, Check]

    @property
    def overall(self) -> Literal["pass", "fail", "incomplete"]:
        statuses = {c.status for c in self.checks.values()}
        if "fail" in statuses:
            return "fail"
        if "skipped" in statuses:
            return "incomplete"
        return "pass"

    def to_dict(self) -> dict:
        return {
            "overall": self.overall,
            "checks": {name: {"status": c.status, "detail": c.detail} for name, c in self.checks.items()},
        }


def _passed(ok: bool, detail: str) -> Check:
    return Check("pass") if ok else Check("fail", detail)


def _source_check(source: str, rendered: str) -> Check:
    difference = first_difference(normalize_tex(source), normalize_tex(rendered))
    return Check("pass") if difference is None else Check("fail", difference)


def _roundtrip_check(rendered: str) -> Check:
    try:
        again = render_resume(import_resume(rendered, approved_at=_ROUNDTRIP_DATE))
    except (TexImportError, RenderError) as exc:
        return Check("fail", f"rendered source could not be re-imported: {exc}")
    difference = first_difference(normalize_tex(rendered), normalize_tex(again))
    return Check("pass") if difference is None else Check("fail", difference)


def _pdf_checks(source: str, rendered: str, compiler: Compiler | None) -> dict[str, Check]:
    if compiler is None:
        return {name: Check("skipped", "no LaTeX compiler available") for name in PDF_CHECKS}
    try:
        expected, actual = compiler(source), compiler(rendered)
    except Exception as exc:  # any compiler failure is a verification failure, reported verbatim
        return {name: Check("fail", f"compile failed: {exc}") for name in PDF_CHECKS}
    result = compare_pdfs(expected, actual)
    return {
        "pages": _passed(result.page_count_equal and result.page_sizes_equal, "page count or size differs"),
        "pdf_text": _passed(result.text_equal, result.text_diff),
        "visual": _passed(result.visual.ok, f"pixel difference ratios per page: {result.visual.page_ratios}"),
        "links": _passed(result.links_equal, result.link_diff),
        "fonts": _passed(result.fonts_equal, result.font_diff),
    }


def verify_reproduction(source: str, resume: Resume, compiler: Compiler | None) -> ReproductionReport:
    try:
        rendered = render_resume(resume)
    except RenderError as exc:
        failed = Check("fail", f"profile could not be rendered: {exc}")
        return ReproductionReport({name: failed for name in ("source", "roundtrip", *PDF_CHECKS)})
    return ReproductionReport(
        {
            "source": _source_check(source, rendered),
            "roundtrip": _roundtrip_check(rendered),
            **_pdf_checks(source, rendered, compiler),
        }
    )
