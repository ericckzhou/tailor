import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.latex.compile import CompileError
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
FAKE_PDF = b"%PDF-1.5 fake"
APPLICATION = {"company": "Acme, Inc.", "role": "Software Engineer", "date": "2026-11-30"}


def make_client(home, compiler) -> TestClient:
    app = create_app(Settings(home=home, port=PORT), compiler=compiler)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def seed_profile(home, sample_tex: str) -> None:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))


@pytest.fixture
def client(home, sample_tex: str) -> TestClient:
    seed_profile(home, sample_tex)
    return make_client(home, lambda tex: FAKE_PDF)


def test_profile_pdf_download_uses_agreed_filename(client: TestClient) -> None:
    response = client.get("/api/profile/resume.pdf")
    assert response.status_code == 200
    assert response.content == FAKE_PDF
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"] == 'attachment; filename="Alex-Example-Resume.pdf"'


def test_create_application(client: TestClient, home) -> None:
    response = client.post("/api/applications", json=APPLICATION, headers=UI)
    assert response.status_code == 201
    body = response.json()
    assert body["id"] == "2026-11-30_acme-inc_software-engineer"
    assert body["pdf_filename"] == "Alex-Example-Resume-Acme-Inc.pdf"
    assert (home / "applications" / f"{body['id']}.pdf").read_bytes() == FAKE_PDF
    assert "path" not in body  # never expose absolute local paths


def test_date_defaults_to_today(client: TestClient) -> None:
    from datetime import date

    body = client.post("/api/applications", json={"company": "Acme", "role": "SWE"}, headers=UI).json()
    assert body["date"] == date.today().isoformat()


def test_list_and_download_application(client: TestClient) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    listing = client.get("/api/applications").json()
    assert [a["id"] for a in listing["applications"]] == [created["id"]]

    pdf = client.get(f"/api/applications/{created['id']}/resume.pdf")
    assert pdf.status_code == 200
    assert pdf.content == FAKE_PDF
    assert pdf.headers["content-disposition"] == 'attachment; filename="Alex-Example-Resume-Acme-Inc.pdf"'


def test_download_unknown_application_is_404(client: TestClient) -> None:
    assert client.get("/api/applications/2026-01-01_nope_nope/resume.pdf").status_code == 404
    assert client.get("/api/applications/..%2Fprofile/resume.pdf").status_code == 404


@pytest.mark.parametrize(
    "body",
    [
        {"company": "", "role": "SWE"},
        {"company": "Acme"},
        {"company": "Acme", "role": "SWE", "job_url": "javascript:alert(1)"},
        {"company": "Acme", "role": "SWE", "date": "30/11/2026"},
        {"company": "Acme", "role": "SWE", "extra": 1},
    ],
)
def test_create_application_validates_input(client: TestClient, body: dict) -> None:
    assert client.post("/api/applications", json=body, headers=UI).status_code == 422


def test_create_application_requires_ui_header(client: TestClient) -> None:
    assert client.post("/api/applications", json=APPLICATION).status_code == 403


def test_requires_a_profile(home) -> None:
    client = make_client(home, lambda tex: FAKE_PDF)
    assert client.post("/api/applications", json=APPLICATION, headers=UI).status_code == 404
    assert client.get("/api/profile/resume.pdf").status_code == 404


def test_requires_pdflatex(home, sample_tex: str) -> None:
    seed_profile(home, sample_tex)
    client = make_client(home, None)
    response = client.post("/api/applications", json=APPLICATION, headers=UI)
    assert response.status_code == 503
    assert "pdflatex" in response.json()["detail"]
    assert client.get("/api/profile/resume.pdf").status_code == 503


def test_compile_failure_is_reported(home, sample_tex: str) -> None:
    def broken(tex: str) -> bytes:
        raise CompileError("pdflatex failed (exit 1):\n! Undefined control sequence.")

    seed_profile(home, sample_tex)
    client = make_client(home, broken)
    response = client.post("/api/applications", json=APPLICATION, headers=UI)
    assert response.status_code == 500
    assert "Undefined control sequence" in response.json()["detail"]
    assert client.get("/api/applications").json() == {"applications": []}


def test_profile_pdf_compile_failure_is_reported(home, sample_tex: str) -> None:
    def broken(tex: str) -> bytes:
        raise CompileError("pdflatex failed (exit 1):\n! Missing $ inserted.")

    seed_profile(home, sample_tex)
    response = make_client(home, broken).get("/api/profile/resume.pdf")
    assert response.status_code == 500
    assert "Missing $ inserted" in response.json()["detail"]


def test_application_uses_rewordings_and_records_them(client: TestClient, home) -> None:
    text = "Built a **FastAPI** service on AWS that cached PostgreSQL queries, cutting report time by 35%."
    body = {**APPLICATION, "posting": "Requirements: FastAPI", "rewordings": {"b.acme-analytics.1": text}}
    created = client.post("/api/applications", json=body, headers=UI)
    assert created.status_code == 201
    details = client.app.state.applications.details(created.json()["id"])
    assert details.report["reworded_bullets"] == ["b.acme-analytics.1"]
    assert details.edits == {"rewordings": {"b.acme-analytics.1": text}}


def test_rewordings_need_a_posting(client: TestClient) -> None:
    body = {**APPLICATION, "rewordings": {"b.acme-analytics.1": "Built a thing."}}
    assert client.post("/api/applications", json=body, headers=UI).status_code == 422


def test_application_uses_skill_edits_and_records_them(client: TestClient, home) -> None:
    skills = {"skill.tools-cloud": ["Kubernetes", "Docker"]}
    body = {**APPLICATION, "posting": "Requirements: Kubernetes", "skills": skills}
    created = client.post("/api/applications", json=body, headers=UI)
    assert created.status_code == 201
    details = client.app.state.applications.details(created.json()["id"])
    assert details.report["edited_skills"] == ["skill.tools-cloud"]
    assert details.edits == {"skills": skills}


def test_application_follows_the_arrangement_and_records_it(client: TestClient) -> None:
    arrangement = {"projects": ["proj.notebook"], "bullets": {}, "hidden": ["proj.trail-planner"], "kept": []}
    body = {**APPLICATION, "posting": "Requirements: React", "arrangement": arrangement}
    created = client.post("/api/applications", json=body, headers=UI)
    assert created.status_code == 201
    details = client.app.state.applications.details(created.json()["id"])
    assert details.report["hidden"] == ["proj.trail-planner"]
    assert details.edits == {"arrangement": arrangement}


def test_arrangement_needs_a_posting(client: TestClient) -> None:
    body = {**APPLICATION, "arrangement": {"hidden": ["proj.notebook"]}}
    assert client.post("/api/applications", json=body, headers=UI).status_code == 422


def test_skill_edits_need_a_posting(client: TestClient) -> None:
    body = {**APPLICATION, "skills": {"skill.tools-cloud": ["Docker"]}}
    assert client.post("/api/applications", json=body, headers=UI).status_code == 422


def test_application_uses_chosen_wording(home, sample_tex: str) -> None:
    from datetime import date

    from app.lexicon import default_lexicon
    from app.profile.variants import add_variant

    text = "Built a **FastAPI** service on AWS that cached PostgreSQL queries, cutting report time by 35%."
    resume = import_resume(sample_tex, approved_at="2026-11-30")
    resume, variant = add_variant(resume, "b.acme-analytics.1", text, on=date(2026, 11, 30), lexicon=default_lexicon())
    ProfileStore(home).save(resume)
    seen: list[str] = []
    client = make_client(home, lambda tex: seen.append(tex) or FAKE_PDF)
    body = {**APPLICATION, "posting": "Requirements: C#", "wordings": {"b.acme-analytics.1": variant.id}}
    assert client.post("/api/applications", json=body, headers=UI).status_code == 201
    assert "cutting report time by 35" in seen[-1]


def test_wording_choices_need_a_posting(client: TestClient) -> None:
    body = {**APPLICATION, "wordings": {"b.acme-analytics.1": "v2"}}
    assert client.post("/api/applications", json=body, headers=UI).status_code == 422


def test_tailored_application_records_its_score(client: TestClient) -> None:
    body = {**APPLICATION, "posting": "Requirements: FastAPI and PostgreSQL"}
    created = client.post("/api/applications", json=body, headers=UI).json()
    assert 0 < created["coverage"] <= 1
    listed = client.get("/api/applications").json()["applications"][0]
    assert listed["coverage"] == created["coverage"]
    assert listed["status"] == "applied"


def test_update_application_status(client: TestClient) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    url = f"/api/applications/{created['id']}/status"
    response = client.put(url, json={"status": "offer"}, headers=UI)
    assert response.status_code == 200
    assert response.json()["status"] == "offer"
    assert client.get("/api/applications").json()["applications"][0]["status"] == "offer"


@pytest.mark.parametrize("body", [{"status": "hired"}, {}, {"status": "offer", "extra": 1}])
def test_update_application_status_validates(client: TestClient, body: dict) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    assert client.put(f"/api/applications/{created['id']}/status", json=body, headers=UI).status_code == 422


def test_update_status_of_unknown_application_is_404(client: TestClient) -> None:
    response = client.put("/api/applications/2026-01-01_nope_nope/status", json={"status": "offer"}, headers=UI)
    assert response.status_code == 404


def test_update_status_requires_ui_header(client: TestClient) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    assert client.put(f"/api/applications/{created['id']}/status", json={"status": "offer"}).status_code == 403


def test_remove_application(client: TestClient) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    response = client.post(f"/api/applications/{created['id']}/remove", json={}, headers=UI)
    assert response.status_code == 200
    assert response.json() == {"removed": created["id"]}
    assert client.get("/api/applications").json()["applications"] == []
    assert client.get(f"/api/applications/{created['id']}/resume.pdf").status_code == 404


def test_remove_unknown_application_is_404(client: TestClient) -> None:
    assert client.post("/api/applications/2026-01-01_nope_nope/remove", json={}, headers=UI).status_code == 404


def test_remove_application_requires_ui_header(client: TestClient) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    assert client.post(f"/api/applications/{created['id']}/remove", json={}).status_code == 403
    assert len(client.get("/api/applications").json()["applications"]) == 1


def test_restore_application(client: TestClient) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    client.post(f"/api/applications/{created['id']}/remove", json={}, headers=UI)
    response = client.post(f"/api/applications/{created['id']}/restore", json={}, headers=UI)
    assert response.status_code == 200
    assert response.json() == created
    assert client.get("/api/applications").json()["applications"] == [created]
    assert client.get(f"/api/applications/{created['id']}/resume.pdf").status_code == 200


def test_restore_gets_a_new_id_when_the_old_one_was_taken_again(client: TestClient) -> None:
    first = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    client.post(f"/api/applications/{first['id']}/remove", json={}, headers=UI)
    second = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    assert second["id"] == first["id"]
    restored = client.post(f"/api/applications/{first['id']}/restore", json={}, headers=UI).json()
    assert restored["id"] == f"{first['id']}-2"
    assert {a["id"] for a in client.get("/api/applications").json()["applications"]} == {first["id"], restored["id"]}


def test_restore_unknown_or_listed_application_is_404(client: TestClient) -> None:
    assert client.post("/api/applications/2026-01-01_nope_nope/restore", json={}, headers=UI).status_code == 404
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    assert client.post(f"/api/applications/{created['id']}/restore", json={}, headers=UI).status_code == 404


def test_restore_application_requires_ui_header(client: TestClient) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    client.post(f"/api/applications/{created['id']}/remove", json={}, headers=UI)
    assert client.post(f"/api/applications/{created['id']}/restore", json={}).status_code == 403
    assert client.get("/api/applications").json()["applications"] == []


def test_application_records_confirmed_terms(client: TestClient, home) -> None:
    text = "Added React components and Jest tests (TDD) for the billing dashboard, raising coverage to 80%."
    body = {
        **APPLICATION, "posting": "Requirements\n- TDD",
        "rewordings": {"b.widget-co.1": text}, "terms": {"b.widget-co.1": ["TDD"], "b.acme-analytics.1": ["TDD"]},
    }  # fmt: skip
    created = client.post("/api/applications", json=body, headers=UI)
    assert created.status_code == 201
    edits = client.app.state.applications.details(created.json()["id"]).edits
    assert edits == {"rewordings": {"b.widget-co.1": text}, "terms": {"b.widget-co.1": ["TDD"]}}


def test_terms_need_a_posting(client: TestClient) -> None:
    body = {**APPLICATION, "terms": {"b.widget-co.1": ["TDD"]}}
    assert client.post("/api/applications", json=body, headers=UI).status_code == 422


def test_application_records_its_pay(client: TestClient) -> None:
    body = {**APPLICATION, "compensation": "$120,000 – $150,000 / year"}
    created = client.post("/api/applications", json=body, headers=UI).json()
    assert (created["salary_min"], created["salary_max"]) == (120_000, 150_000)
    assert (created["salary_currency"], created["salary_period"]) == ("USD", "year")
    listed = client.get("/api/applications").json()["applications"][0]
    assert listed["salary_max"] == 150_000


@pytest.mark.parametrize("compensation", [None, "", "  "])
def test_pay_is_optional(client: TestClient, compensation) -> None:
    created = client.post("/api/applications", json={**APPLICATION, "compensation": compensation}, headers=UI).json()
    assert [created[k] for k in ("salary_min", "salary_max", "salary_currency", "salary_period")] == [None] * 4


def test_unreadable_pay_is_rejected(client: TestClient) -> None:
    response = client.post("/api/applications", json={**APPLICATION, "compensation": "competitive"}, headers=UI)
    assert response.status_code == 422
    assert "compensation" in response.text


# -- tracking link and milestones ----------------------------------------------


def test_set_tracking_url(client: TestClient) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    url = f"/api/applications/{created['id']}/tracking-url"
    response = client.put(url, json={"tracking_url": "https://careers.example.com/me"}, headers=UI)
    assert response.status_code == 200
    assert response.json()["tracking_url"] == "https://careers.example.com/me"
    assert client.get("/api/applications").json()["applications"][0]["tracking_url"] == "https://careers.example.com/me"
    assert client.put(url, json={"tracking_url": None}, headers=UI).json()["tracking_url"] is None


@pytest.mark.parametrize(
    "body",
    [
        {"tracking_url": "javascript:alert(1)"},
        {"tracking_url": "ftp://example.com"},
        {"tracking_url": "https://exa mple.com"},
        {"tracking_url": "https://" + "a" * 2000},
        {},
        {"tracking_url": None, "extra": 1},
    ],
)
def test_tracking_url_validates(client: TestClient, body: dict) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    assert client.put(f"/api/applications/{created['id']}/tracking-url", json=body, headers=UI).status_code == 422


def test_tracking_url_unknown_application_and_header(client: TestClient) -> None:
    missing = client.put("/api/applications/2026-01-01_nope_nope/tracking-url", json={"tracking_url": None}, headers=UI)
    assert missing.status_code == 404
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    assert client.put(f"/api/applications/{created['id']}/tracking-url", json={"tracking_url": None}).status_code == 403


def test_milestone_lifecycle(client: TestClient) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    base = f"/api/applications/{created['id']}/events"

    added = client.post(base, json={"kind": "interview", "date": "2026-12-10", "time": "14:00"}, headers=UI)
    assert added.status_code == 201
    event = added.json()
    assert event["application_id"] == created["id"]
    assert (event["kind"], event["date"], event["time"]) == ("interview", "2026-12-10", "14:00")

    assert client.get(base).json() == {"events": [event]}

    changed = client.put(f"{base}/{event['id']}", json={"kind": "offer_deadline", "date": "2026-12-12"}, headers=UI)
    assert changed.status_code == 200
    assert (changed.json()["kind"], changed.json()["time"]) == ("offer_deadline", None)

    removed = client.post(f"{base}/{event['id']}/remove", json={}, headers=UI)
    assert removed.status_code == 200
    assert removed.json() == {"removed": event["id"]}
    assert client.get(base).json() == {"events": []}
    assert client.post(f"{base}/{event['id']}/remove", json={}, headers=UI).status_code == 404
    assert client.put(f"{base}/{event['id']}", json={"kind": "other", "date": "2026-12-12"}, headers=UI).status_code == 404


def test_milestones_validate_and_need_the_ui_header(client: TestClient) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    base = f"/api/applications/{created['id']}/events"
    assert client.post(base, json={"kind": "party", "date": "2026-12-10"}, headers=UI).status_code == 422
    assert client.post(base, json={"kind": "interview", "date": "2026-12-10"}).status_code == 403
    assert client.get("/api/applications/2026-01-01_nope_nope/events").status_code == 404
    assert client.post("/api/applications/2026-01-01_nope_nope/events", json={"kind": "other", "date": "2026-12-10"}, headers=UI).status_code == 404


def test_events_in_a_range(client: TestClient) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    base = f"/api/applications/{created['id']}/events"
    client.post(base, json={"kind": "interview", "date": "2026-12-10"}, headers=UI)
    client.post(base, json={"kind": "other", "date": "2027-02-01"}, headers=UI)

    found = client.get("/api/events", params={"from": "2026-12-01", "to": "2026-12-31"}).json()["events"]
    assert len(found) == 1
    assert (found[0]["company"], found[0]["role"], found[0]["status"]) == ("Acme, Inc.", "Software Engineer", "applied")


@pytest.mark.parametrize(
    "params",
    [
        {"from": "2026-12-01"},
        {"from": "2026-12-31", "to": "2026-12-01"},
        {"from": "2026-12-01", "to": "nope"},
        {"from": "2020-01-01", "to": "2026-12-31"},
    ],
)
def test_events_range_validates(client: TestClient, params: dict) -> None:
    assert client.get("/api/events", params=params).status_code == 422


def test_earlier_applications_for_the_same_job(client: TestClient) -> None:
    client.post("/api/applications", json={**APPLICATION, "job_url": "https://jobs.lever.co/acme/1"}, headers=UI)
    client.post("/api/applications", json={"company": "Acme", "role": "Sr. Software Engineer", "date": "2026-11-01"}, headers=UI)
    client.post("/api/applications", json={"company": "Acme", "role": "Office Manager", "date": "2026-11-02"}, headers=UI)

    body = client.get(
        "/api/applications/earlier",
        params={"company": "ACME Inc", "role": "Software Engineer", "url": "https://jobs.lever.co/acme/1/apply?utm_source=x"},
    ).json()
    assert [(a["id"], a["reason"]) for a in body["applications"]] == [
        ("2026-11-30_acme-inc_software-engineer", "url"),
        ("2026-11-01_acme_sr-software-engineer", "company_role"),
    ]
    first = body["applications"][0]
    assert set(first) == {"id", "company", "role", "date", "status", "reason"}
    assert first["status"] == "applied"


def test_no_earlier_applications(client: TestClient) -> None:
    assert client.get("/api/applications/earlier", params={"company": "Initech", "role": "Analyst"}).json() == {"applications": []}
    assert client.get("/api/applications/earlier").json() == {"applications": []}


def test_earlier_applications_ignore_removed_ones(client: TestClient) -> None:
    created = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    client.post(f"/api/applications/{created['id']}/remove", json={}, headers=UI)
    body = client.get("/api/applications/earlier", params={"company": "Acme", "role": "Software Engineer"}).json()
    assert body == {"applications": []}


@pytest.mark.parametrize("params", [{"company": "x" * 201}, {"role": "x" * 201}, {"url": "https://x.example/" + "a" * 2000}])
def test_earlier_applications_validation(client: TestClient, params: dict) -> None:
    assert client.get("/api/applications/earlier", params=params).status_code == 422
