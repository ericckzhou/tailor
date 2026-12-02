"""Cover letter API, and cover letters saved with an application."""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
POSTING = "Backend Developer\nat Initech\n\nRequirements\n- PostgreSQL\n- FastAPI"
ACME = "b.acme-analytics.1"
GOOD = {"paragraphs": [{"text": "At Acme Analytics I cut report generation time by 35%.", "evidence": [ACME]}]}
BAD = {"paragraphs": [{"text": "I cut report generation time by 90%.", "evidence": [ACME]}]}
APPLICATION = {"company": "Initech", "role": "Backend Developer", "date": "2026-12-01", "posting": POSTING}


class FakeRewriter:
    model = "fake-model"

    def __init__(self, answer: Any) -> None:
        self.answer = answer
        self.calls: list[tuple[str, str, dict]] = []

    def propose(self, request):  # pragma: no cover - not used here
        raise AssertionError

    def structured(self, system: str, user: str, tool: dict) -> Any:
        self.calls.append((system, user, tool))
        return self.answer


class Compiler:
    def __init__(self) -> None:
        self.sources: list[str] = []

    def __call__(self, tex: str) -> bytes:
        self.sources.append(tex)
        return b"%PDF-1.5 letter" if "Sincerely," in tex else b"%PDF-1.5 resume"


@pytest.fixture
def rewriter() -> FakeRewriter:
    return FakeRewriter(GOOD)


@pytest.fixture
def compiler() -> Compiler:
    return Compiler()


@pytest.fixture
def client(home, sample_tex: str, rewriter: FakeRewriter, compiler: Compiler) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, port=PORT), compiler=compiler, rewriter=rewriter)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def draft_body(**extra: Any) -> dict:
    return {"posting": POSTING, "company": "Initech", "role": "Backend Developer", "send_posting": True, **extra}


def test_draft_needs_the_posting_opt_in(client: TestClient, rewriter: FakeRewriter) -> None:
    body = draft_body()
    del body["send_posting"]
    assert client.post("/api/letter/draft", json=body, headers=UI).status_code == 422
    assert client.post("/api/letter/draft", json=draft_body(send_posting=False), headers=UI).status_code == 422
    assert rewriter.calls == []


def test_draft_returns_the_letter_and_its_checks(client: TestClient, rewriter: FakeRewriter) -> None:
    response = client.post("/api/letter/draft", json=draft_body(instruction="short"), headers=UI)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["model"] == "fake-model"
    assert body["filename"] == "Alex-Example-Cover-Letter-Initech.pdf"
    assert body["letter"]["greeting"] == "Dear Hiring Manager,"
    assert body["letter"]["paragraphs"] == GOOD["paragraphs"]
    assert body["checks"] == [{"ok": True, "violations": [], "unknown_evidence": []}]
    assert json.loads(rewriter.calls[0][1])["job"]["posting"] == POSTING


def test_check_reports_what_a_paragraph_cannot_back(client: TestClient) -> None:
    response = client.post("/api/letter/check", json={"letter": BAD, "company": "Initech", "role": "Dev"}, headers=UI)
    assert response.status_code == 200
    [check] = response.json()["checks"]
    assert not check["ok"] and check["violations"][0]["value"] == "90%"


def test_letter_pdf_preview(client: TestClient, compiler: Compiler) -> None:
    response = client.post("/api/letter/pdf", json={"letter": GOOD, "company": "Initech", "date": "2026-12-01"}, headers=UI)
    assert response.status_code == 200
    assert response.content == b"%PDF-1.5 letter"
    assert response.headers["content-disposition"] == 'attachment; filename="Alex-Example-Cover-Letter-Initech.pdf"'
    assert "December 1, 2026" in compiler.sources[-1]


def test_application_saves_a_checked_letter(client: TestClient, home) -> None:
    created = client.post("/api/applications", json={**APPLICATION, "cover_letter": GOOD}, headers=UI)
    assert created.status_code == 201, created.text
    record = created.json()
    assert record["letter_filename"] == "Alex-Example-Cover-Letter-Initech.pdf"
    letter_file = home / "applications" / f"{record['id']}.letter.pdf"
    assert letter_file.read_bytes() == b"%PDF-1.5 letter"
    assert (home / "applications" / f"{record['id']}.pdf").read_bytes() == b"%PDF-1.5 resume"

    download = client.get(f"/api/applications/{record['id']}/cover-letter.pdf")
    assert download.status_code == 200 and download.content == b"%PDF-1.5 letter"
    assert download.headers["content-disposition"] == 'attachment; filename="Alex-Example-Cover-Letter-Initech.pdf"'
    [listed] = client.get("/api/applications").json()["applications"]
    assert listed["letter_filename"] == "Alex-Example-Cover-Letter-Initech.pdf"


def test_application_refuses_a_letter_that_fails_its_check(client: TestClient, home) -> None:
    response = client.post("/api/applications", json={**APPLICATION, "cover_letter": BAD}, headers=UI)
    assert response.status_code == 422
    assert "90%" in response.json()["detail"]
    assert client.get("/api/applications").json()["applications"] == []


def test_letter_needs_a_posting(client: TestClient) -> None:
    body = {"company": "Initech", "role": "Dev", "cover_letter": GOOD}
    assert client.post("/api/applications", json=body, headers=UI).status_code == 422


def test_application_without_letter_has_none(client: TestClient) -> None:
    record = client.post("/api/applications", json=APPLICATION, headers=UI).json()
    assert record["letter_filename"] is None
    assert client.get(f"/api/applications/{record['id']}/cover-letter.pdf").status_code == 404


def test_remove_and_restore_carry_the_letter(client: TestClient, home) -> None:
    record = client.post("/api/applications", json={**APPLICATION, "cover_letter": GOOD}, headers=UI).json()
    letter_file = home / "applications" / f"{record['id']}.letter.pdf"
    client.post(f"/api/applications/{record['id']}/remove", json={}, headers=UI)
    assert not letter_file.exists()
    assert len(list((home / "applications" / ".trash").glob("*.letter.pdf"))) == 1
    client.post(f"/api/applications/{record['id']}/restore", json={}, headers=UI)
    assert letter_file.read_bytes() == b"%PDF-1.5 letter"
