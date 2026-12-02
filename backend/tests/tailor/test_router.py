import pytest
from fastapi.testclient import TestClient
from helpers.pdf import make_pdf

from app.core.config import Settings
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
FAKE_PDF = b"%PDF-1.5 fake"
POSTING = "Requirements\n- C# and ASP.NET\n- Kubernetes\nNice to have\n- React\n"


@pytest.fixture
def client(home, sample_tex: str) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, port=PORT), compiler=lambda tex: FAKE_PDF)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def test_preview(client: TestClient, home) -> None:
    response = client.post("/api/tailor/preview", json={"posting": POSTING}, headers=UI)
    assert response.status_code == 200
    body = response.json()
    assert [m["term"] for m in body["report"]["matched"]] == ["ASP.NET", "C#", "React"]
    assert [m["term"] for m in body["report"]["missing"]] == ["Kubernetes"]
    acme = body["entries"][0]
    assert acme["id"] == "exp.acme-analytics"
    assert [b["id"] for b in acme["bullets"]] == ["b.acme-analytics.2", "b.acme-analytics.1"]
    assert acme["bullets"][0]["text"].startswith("Built a C#/ASP.NET")
    assert not (home / "applications").exists()
    assert body["job"] == {"company": None, "role": None, "compensation": None}


def test_preview_guesses_company_and_role(client: TestClient) -> None:
    posting = "Backend Developer\nat Initech\n\n" + POSTING + "\nSalary: $120K - $150K"
    body = client.post("/api/tailor/preview", json={"posting": posting}, headers=UI).json()
    assert body["job"] == {
        "company": "Initech",
        "role": "Backend Developer",
        "compensation": "$120,000 – $150,000 / year",
    }


def test_preview_with_options(client: TestClient) -> None:
    body = client.post(
        "/api/tailor/preview",
        json={"posting": POSTING, "options": {"max_projects": 1, "max_bullets_per_entry": 1}},
        headers=UI,
    ).json()
    assert [e["id"] for e in body["entries"] if e["kind"] == "project"] == ["proj.trail-planner"]
    assert body["report"]["dropped_entries"] == ["proj.notebook"]


@pytest.mark.parametrize(
    "payload",
    [{}, {"posting": ""}, {"posting": "x" * 50_001}, {"posting": "ok", "options": {"max_projects": -1}}],
)
def test_preview_validation(client: TestClient, payload: dict) -> None:
    assert client.post("/api/tailor/preview", json=payload, headers=UI).status_code == 422


def test_preview_requires_profile(home) -> None:
    app = create_app(Settings(home=home, port=PORT), compiler=None)
    client = TestClient(app, base_url=f"http://127.0.0.1:{PORT}")
    assert client.post("/api/tailor/preview", json={"posting": POSTING}, headers=UI).status_code == 404


def test_tailored_application_archives_posting_and_report(client: TestClient, home) -> None:
    payload = {"company": "Acme", "role": "Backend", "date": "2026-11-30", "posting": POSTING, "options": {"max_projects": 1}}
    response = client.post("/api/applications", json=payload, headers=UI)
    assert response.status_code == 201
    record = response.json()
    assert record["tailored"] is True

    details = client.app.state.applications.details(record["id"])
    assert details.posting == POSTING
    assert details.report["dropped_entries"] == ["proj.notebook"]
    assert details.edits == {}
    assert [p.name for p in (home / "applications").iterdir()] == [f"{record['id']}.pdf"]
    tex = details.tex
    assert tex.index("C\\#/ASP.NET export tool") < tex.index("caching PostgreSQL")
    assert "hybrid retrieval" not in tex


def test_untailored_application_has_no_posting_files(client: TestClient, home) -> None:
    record = client.post("/api/applications", json={"company": "Acme", "role": "Backend"}, headers=UI).json()
    assert record["tailored"] is False
    details = client.app.state.applications.details(record["id"])
    assert (details.posting, details.report) == (None, None)


def test_options_without_posting_is_rejected(client: TestClient) -> None:
    payload = {"company": "Acme", "role": "Backend", "options": {"max_projects": 1}}
    assert client.post("/api/applications", json=payload, headers=UI).status_code == 422


AI_A1 = "Built a **FastAPI** service on AWS that cached PostgreSQL queries, cutting report time by 35%."


def test_preview_marks_the_default_wording(client: TestClient) -> None:
    version = client.get("/api/profile/bullets", headers=UI).json()["profile_version"]
    added = client.post(
        "/api/profile/bullets/b.acme-analytics.1/variants",
        json={"text": "Cut report time by 35% by caching PostgreSQL queries behind a FastAPI service on AWS.",
              "profile_version": version},
        headers=UI,
    ).json()
    client.post(
        "/api/profile/bullets/b.acme-analytics.1/preferred",
        json={"variant_id": added["variant_id"], "profile_version": added["profile_version"]},
        headers=UI,
    )
    preview = client.post("/api/tailor/preview", json={"posting": POSTING}, headers=UI).json()
    shown = next(b for e in preview["entries"] for b in e["bullets"] if b["id"] == "b.acme-analytics.1")
    assert shown["variant_id"] == added["variant_id"]
    assert [w["default"] for w in shown["wordings"]] == [False, True]


def test_preview_uses_fact_checked_rewordings(client: TestClient) -> None:
    rewordings = {"b.acme-analytics.1": AI_A1}
    body = client.post(
        "/api/tailor/preview", json={"posting": POSTING, "rewordings": rewordings}, headers=UI
    ).json()
    texts = {b["id"]: b["text"] for e in body["entries"] for b in e["bullets"]}
    assert texts["b.acme-analytics.1"] == AI_A1
    assert body["report"]["reworded_bullets"] == ["b.acme-analytics.1"]


def test_preview_scores_own_wordings_for_comparison(client: TestClient) -> None:
    plain = client.post("/api/tailor/preview", json={"posting": POSTING}, headers=UI).json()
    assert plain["baseline_coverage"] is None
    reworded = client.post(
        "/api/tailor/preview",
        json={"posting": POSTING, "rewordings": {"b.acme-analytics.1": AI_A1}},
        headers=UI,
    ).json()
    assert reworded["baseline_coverage"] == plain["report"]["coverage"]


@pytest.mark.parametrize(
    "rewordings",
    [{"B.Bad Id": "x"}, {"b.acme-analytics.1": "   "}, {"b.acme-analytics.1": "x" * 601}, {f"b.x{i}": "x" for i in range(61)}],
)
def test_preview_rejects_malformed_rewordings(client: TestClient, rewordings: dict) -> None:
    response = client.post("/api/tailor/preview", json={"posting": POSTING, "rewordings": rewordings}, headers=UI)
    assert response.status_code == 422


SKILLS = {"skill.tools-cloud": ["Kubernetes", "Docker"]}


def test_preview_uses_skill_edits(client: TestClient) -> None:
    plain = client.post("/api/tailor/preview", json={"posting": POSTING}, headers=UI).json()
    body = client.post("/api/tailor/preview", json={"posting": POSTING, "skills": SKILLS}, headers=UI).json()
    tools = next(s for s in body["skills"] if s["id"] == "skill.tools-cloud")
    assert tools["items"] == ["Kubernetes", "Docker"]
    assert body["report"]["edited_skills"] == ["skill.tools-cloud"]
    assert "Kubernetes" in [m["term"] for m in body["report"]["matched"]]
    assert body["report"]["coverage"] > plain["report"]["coverage"]
    assert body["baseline_coverage"] is None


def test_baseline_keeps_skill_edits_and_drops_only_rewordings(client: TestClient) -> None:
    edited = client.post("/api/tailor/preview", json={"posting": POSTING, "skills": SKILLS}, headers=UI).json()
    both = client.post(
        "/api/tailor/preview",
        json={"posting": POSTING, "skills": SKILLS, "rewordings": {"b.acme-analytics.1": AI_A1}},
        headers=UI,
    ).json()
    assert both["baseline_coverage"] == edited["report"]["coverage"]


def test_pdf_uses_skill_edits(home, sample_tex: str) -> None:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    seen: list[str] = []

    def compiler(tex: str) -> bytes:
        seen.append(tex)
        return make_pdf(["resume"])

    app = create_app(Settings(home=home, port=PORT), compiler=compiler)
    client = TestClient(app, base_url=f"http://127.0.0.1:{PORT}")
    body = {"posting": POSTING, "skills": {"skill.tools-cloud": ["Kubernetes", "Docker"]}}
    assert client.post("/api/tailor/pdf", json=body, headers=UI).status_code == 200
    assert "Kubernetes, Docker" in seen[-1]


@pytest.mark.parametrize(
    "skills",
    [
        {"Bad Id": ["x"]},
        {"skill.tools-cloud": ["  "]},
        {"skill.tools-cloud": ["Docker, Git"]},
        {"skill.tools-cloud": ["x" * 81]},
        {"skill.tools-cloud": ["**Docker"]},
        {"skill.tools-cloud": ["x"] * 41},
    ],
)
def test_preview_rejects_malformed_skill_edits(client: TestClient, skills: dict) -> None:
    response = client.post("/api/tailor/preview", json={"posting": POSTING, "skills": skills}, headers=UI)
    assert response.status_code == 422


def _with_second_wording(home, sample_tex: str):
    from datetime import date

    from app.lexicon import default_lexicon
    from app.profile.variants import add_variant

    resume = import_resume(sample_tex, approved_at="2026-11-30")
    resume, variant = add_variant(resume, "b.acme-analytics.1", AI_A1, on=date(2026, 11, 30), lexicon=default_lexicon())
    ProfileStore(home).save(resume)
    original = next(b for b in resume.all_bullets() if b.id == "b.acme-analytics.1").variants[0]
    return original, variant


def test_preview_lists_saved_wordings_and_uses_the_chosen_one(home, sample_tex: str) -> None:
    original, second = _with_second_wording(home, sample_tex)
    client = TestClient(create_app(Settings(home=home, port=PORT), compiler=lambda tex: FAKE_PDF), base_url=f"http://127.0.0.1:{PORT}")

    def bullet(body: dict) -> dict:
        return next(b for e in body["entries"] for b in e["bullets"] if b["id"] == "b.acme-analytics.1")

    plain = bullet(client.post("/api/tailor/preview", json={"posting": POSTING}, headers=UI).json())
    assert plain["variant_id"] == original.id
    assert plain["wordings"] == [
        {"id": original.id, "text": original.text, "default": False},
        {"id": second.id, "text": AI_A1, "default": False},
    ]

    body = client.post(
        "/api/tailor/preview", json={"posting": POSTING, "wordings": {"b.acme-analytics.1": second.id}}, headers=UI
    ).json()
    assert (bullet(body)["variant_id"], bullet(body)["text"]) == (second.id, AI_A1)
    assert body["report"]["reworded_bullets"] == []


def test_pdf_uses_chosen_wording(home, sample_tex: str) -> None:
    _, second = _with_second_wording(home, sample_tex)
    seen: list[str] = []

    def compiler(tex: str) -> bytes:
        seen.append(tex)
        return make_pdf(["resume"])

    client = TestClient(create_app(Settings(home=home, port=PORT), compiler=compiler), base_url=f"http://127.0.0.1:{PORT}")
    body = {"posting": POSTING, "wordings": {"b.acme-analytics.1": second.id}}
    assert client.post("/api/tailor/pdf", json=body, headers=UI).status_code == 200
    assert "cutting report time by 35" in seen[-1]


@pytest.mark.parametrize("wordings", [{"Bad Id": "v2"}, {"b.acme-analytics.1": "Bad Id"}, {f"b.x{i}": "v2" for i in range(61)}])
def test_preview_rejects_malformed_wordings(client: TestClient, wordings: dict) -> None:
    response = client.post("/api/tailor/preview", json={"posting": POSTING, "wordings": wordings}, headers=UI)
    assert response.status_code == 422


GAP_POSTING = "Requirements\n- TDD\n- Jest"
TDD_A = "Added React components and Jest tests (TDD) for the billing dashboard, raising coverage to 80%."


def test_preview_and_pdf_accept_confirmed_terms(home, sample_tex: str) -> None:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    seen: list[str] = []

    def compiler(tex: str) -> bytes:
        seen.append(tex)
        return make_pdf(["resume"])

    client = TestClient(create_app(Settings(home=home, port=PORT), compiler=compiler), base_url=f"http://127.0.0.1:{PORT}")
    body = {"posting": GAP_POSTING, "rewordings": {"b.widget-co.1": TDD_A}, "terms": {"b.widget-co.1": ["TDD"]}}
    preview = client.post("/api/tailor/preview", json=body, headers=UI).json()
    assert preview["report"]["reworded_bullets"] == ["b.widget-co.1"]
    assert client.post("/api/tailor/pdf", json=body, headers=UI).status_code == 200
    assert "(TDD)" in seen[-1]
    without = {**body, "terms": {}}
    assert client.post("/api/tailor/preview", json=without, headers=UI).json()["report"]["reworded_bullets"] == []


@pytest.mark.parametrize("terms", [{"B.Bad": ["TDD"]}, {"b.widget-co.1": [""]}, {"b.widget-co.1": ["x" * 81]}])
def test_preview_rejects_malformed_terms(client: TestClient, terms: dict) -> None:
    response = client.post("/api/tailor/preview", json={"posting": POSTING, "terms": terms}, headers=UI)
    assert response.status_code == 422


def test_preview_follows_the_arrangement_and_lists_what_is_left_out(client: TestClient) -> None:
    arrangement = {
        "projects": ["proj.notebook"],
        "bullets": {"exp.acme-analytics": ["b.acme-analytics.1"]},
        "hidden": ["b.notebook.1", "exp.widget-co"],
    }
    body = client.post(
        "/api/tailor/preview",
        json={"posting": POSTING, "options": {"max_projects": 1}, "arrangement": arrangement},
        headers=UI,
    ).json()
    assert [e["id"] for e in body["entries"]] == ["exp.acme-analytics", "proj.notebook"]
    assert [b["id"] for b in body["entries"][0]["bullets"]] == ["b.acme-analytics.1", "b.acme-analytics.2"]
    assert [(i["id"], i["kind"], i["reason"]) for i in body["left_out"]] == [
        ("exp.widget-co", "experience", "hidden"),
        ("b.notebook.1", "bullet", "hidden"),
        ("proj.trail-planner", "project", "limit"),
    ]
    bullet = body["left_out"][1]
    assert bullet["entry_id"] == "proj.notebook"
    assert bullet["title"]


def test_preview_puts_back_a_kept_project(client: TestClient) -> None:
    body = client.post(
        "/api/tailor/preview",
        json={"posting": POSTING, "options": {"max_projects": 1}, "arrangement": {"kept": ["proj.notebook"]}},
        headers=UI,
    ).json()
    assert [e["id"] for e in body["entries"] if e["kind"] == "project"] == ["proj.notebook"]


def test_preview_rejects_a_bad_arrangement(client: TestClient) -> None:
    arrangement = {"hidden": ["proj.notebook"], "kept": ["proj.notebook"]}
    response = client.post("/api/tailor/preview", json={"posting": POSTING, "arrangement": arrangement}, headers=UI)
    assert response.status_code == 422


def test_pdf_follows_the_arrangement(home, sample_tex: str) -> None:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    seen: list[str] = []

    def compiler(tex: str) -> bytes:
        seen.append(tex)
        return make_pdf(["resume"])

    app = create_app(Settings(home=home, port=PORT), compiler=compiler)
    client = TestClient(app, base_url=f"http://127.0.0.1:{PORT}")
    body = {"posting": POSTING, "fit_one_page": True, "arrangement": {"hidden": ["proj.notebook"]}}
    assert client.post("/api/tailor/pdf", json=body, headers=UI).status_code == 200
    assert "Notebook" not in seen[-1]


class StubFetcher:
    def __init__(self, result) -> None:
        self.result = result
        self.asked: list[str] = []

    def fetch(self, url: str):
        self.asked.append(url)
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


def test_fetch_posting(client: TestClient) -> None:
    from app.tailor.fetch import FetchedPosting

    stub = StubFetcher(FetchedPosting(text="Backend Developer\nInitech\n\nPython", company="Initech", role="Backend Developer",
                                      url="https://job-boards.greenhouse.io/initech/jobs/1"))  # fmt: skip
    client.app.state.posting_fetcher = stub
    response = client.post("/api/tailor/fetch-posting", json={"url": " https://boards.greenhouse.io/initech/jobs/1 "}, headers=UI)
    assert response.status_code == 200
    assert response.json() == {
        "text": "Backend Developer\nInitech\n\nPython",
        "company": "Initech",
        "role": "Backend Developer",
        "url": "https://job-boards.greenhouse.io/initech/jobs/1",
    }
    assert stub.asked == ["https://boards.greenhouse.io/initech/jobs/1"]


def test_fetch_posting_failure_is_explained(client: TestClient) -> None:
    from app.tailor.fetch import FetchError

    client.app.state.posting_fetcher = StubFetcher(FetchError("the page answered 404. Paste the posting instead."))
    response = client.post("/api/tailor/fetch-posting", json={"url": "https://jobs.example/1"}, headers=UI)
    assert response.status_code == 422
    assert response.json() == {"detail": "the page answered 404. Paste the posting instead."}


@pytest.mark.parametrize("payload", [{}, {"url": ""}, {"url": "https://x.example/" + "a" * 2000}, {"url": "x", "extra": 1}])
def test_fetch_posting_validation(client: TestClient, payload: dict) -> None:
    client.app.state.posting_fetcher = StubFetcher(AssertionError("never fetched"))
    assert client.post("/api/tailor/fetch-posting", json=payload, headers=UI).status_code == 422


def test_app_has_a_real_posting_fetcher(client: TestClient) -> None:
    from app.tailor.fetch import PostingFetcher

    assert isinstance(client.app.state.posting_fetcher, PostingFetcher)
