import json

import pytest
from fastapi.testclient import TestClient
from helpers.pdf import make_pdf

from app.core.config import Settings
from app.export.fit import tailor_to_fit
from app.export.pages import page_count
from app.latex.compile import compile_tex
from app.latex.importer import import_resume
from app.lexicon import default_lexicon
from app.main import create_app
from app.models.resume import Resume
from app.profile.store import ProfileStore
from app.tailor.plan import TailorOptions

PORT = 8765
UI = {"X-Tailor-Client": "ui"}
POSTING = "Requirements\n- C# and ASP.NET\n- React\n"


def pages_by_items(limit: int):
    """A fake compiler: one page while at most ``limit`` bullets are printed, else two."""
    calls: list[str] = []

    def compile_fake(tex: str) -> bytes:
        calls.append(tex)
        return make_pdf(["x"], pages=1 if tex.count("\\resumeItem{") <= limit else 2)

    compile_fake.calls = calls
    return compile_fake


@pytest.fixture(scope="module")
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


def test_page_count() -> None:
    assert page_count(make_pdf(["a"], pages=3)) == 3


def test_fitting_resume_is_left_alone(resume: Resume) -> None:
    fit = tailor_to_fit(resume, POSTING, default_lexicon(), TailorOptions(), pages_by_items(99))
    assert (fit.pages, fit.fits, fit.attempts) == (1, True, 1)
    assert fit.options == TailorOptions()


def test_overflow_drops_least_relevant_project(resume: Resume) -> None:
    compiler = pages_by_items(5)
    fit = tailor_to_fit(resume, POSTING, default_lexicon(), TailorOptions(), compiler)
    assert fit.fits and fit.pages == 1 and fit.attempts == 2
    assert fit.options == TailorOptions(max_bullets_per_entry=2, max_projects=1)
    assert [p.id for p in fit.result.resume.projects] == ["proj.trail-planner"]
    assert fit.result.report.dropped_entries == ("proj.notebook",)
    assert fit.tex == compiler.calls[-1]


def test_reports_shortest_attempt_when_nothing_fits(resume: Resume) -> None:
    compiler = pages_by_items(0)
    fit = tailor_to_fit(resume, POSTING, default_lexicon(), TailorOptions(), compiler)
    assert not fit.fits and fit.pages == 2
    assert fit.attempts == len(compiler.calls) >= 2


def test_user_limits_are_never_loosened(resume: Resume) -> None:
    options = TailorOptions(max_projects=1, max_bullets_per_entry=1, max_experience=1)
    compiler = pages_by_items(0)
    tailor_to_fit(resume, POSTING, default_lexicon(), options, compiler)
    assert len(compiler.calls) == 1  # nothing tighter is tried below one bullet, project and job


def test_large_bank_drops_least_relevant_experience(resume: Resume) -> None:
    from datetime import date

    from app.models.resume import DateRange
    from app.profile.entries import add_experience

    bank = resume
    for n, year in enumerate(("2015", "2014", "2013"), start=1):
        bank, _ = add_experience(
            bank, title="Clerk", company=f"Shop {n}", location="Town", dates=DateRange(start=f"{year}-01", end=f"{year}-06"),
            bullets=("Answered customer questions.",), on=date(2026, 11, 30), lexicon=default_lexicon(),
        )
    fit = tailor_to_fit(bank, POSTING, default_lexicon(), TailorOptions(), pages_by_items(5))
    assert fit.fits and fit.options.max_experience is not None
    kept = [e.id for e in fit.result.resume.experience]
    assert "exp.acme-analytics" in kept  # the job that matches the posting survives
    assert kept == [e.id for e in bank.experience if e.id in kept]  # in date order
    assert not any(k.startswith("exp.shop") for k in kept)


@pytest.fixture
def client(home, sample_tex: str) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, port=PORT), compiler=pages_by_items(5), rewriter=None)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def test_tailored_pdf_endpoint(client: TestClient) -> None:
    plain = client.post("/api/tailor/pdf", json={"posting": POSTING}, headers=UI)
    assert plain.status_code == 200
    assert plain.headers["content-type"] == "application/pdf"
    assert (plain.headers["x-tailor-pages"], plain.headers["x-tailor-fits"]) == ("2", "false")

    fitted = client.post("/api/tailor/pdf", json={"posting": POSTING, "fit_one_page": True}, headers=UI)
    assert (fitted.headers["x-tailor-pages"], fitted.headers["x-tailor-fits"]) == ("1", "true")
    assert json.loads(fitted.headers["x-tailor-options"]) == {
        "max_bullets_per_entry": 2, "max_projects": 1, "max_experience": None
    }


def test_tailored_pdf_needs_compiler(home, sample_tex: str) -> None:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    client = TestClient(create_app(Settings(home=home, port=PORT), compiler=None, rewriter=None), base_url=f"http://127.0.0.1:{PORT}")
    assert client.post("/api/tailor/pdf", json={"posting": POSTING}, headers=UI).status_code == 503


def test_application_fit_one_page(client: TestClient, home) -> None:
    payload = {"company": "Acme", "role": "Dev", "date": "2026-11-30", "posting": POSTING, "fit_one_page": True}
    response = client.post("/api/applications", json=payload, headers=UI)
    assert response.status_code == 201
    record = response.json()
    assert record["pages"] == 1
    report = json.loads((home / "applications" / record["id"] / "tailoring.json").read_text(encoding="utf-8"))
    assert report["layout"] == {
        "pages": 1,
        "fits": True,
        "options": {"max_bullets_per_entry": 2, "max_projects": 1, "max_experience": None},
        "attempts": 2,
    }


def test_fit_one_page_needs_posting(client: TestClient) -> None:
    response = client.post("/api/applications", json={"company": "A", "role": "B", "fit_one_page": True}, headers=UI)
    assert response.status_code == 422


@pytest.mark.requires_tex
def test_sample_resume_fits_one_page_for_real(resume: Resume) -> None:
    fit = tailor_to_fit(resume, POSTING, default_lexicon(), TailorOptions(), compile_tex)
    assert fit.fits and fit.attempts == 1


def test_tailored_pdf_uses_rewordings(home, sample_tex: str) -> None:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    compiler = pages_by_items(99)
    client = TestClient(create_app(Settings(home=home, port=PORT), compiler=compiler, rewriter=None), base_url=f"http://127.0.0.1:{PORT}")
    text = "Built a **FastAPI** service on AWS that cached PostgreSQL queries, cutting report time by 35%."
    body = {"posting": POSTING, "fit_one_page": True, "rewordings": {"b.acme-analytics.1": text}}
    assert client.post("/api/tailor/pdf", json=body, headers=UI).status_code == 200
    assert "that cached PostgreSQL queries" in compiler.calls[-1]
