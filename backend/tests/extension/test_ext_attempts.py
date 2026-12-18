"""The extension's view of staged applications: exact job-key matching and the staged PDFs."""

import hashlib
import socket

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.export.store import connect
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore

PORT = 8417
UI = {"X-Tailor-Client": "ui", "Origin": f"http://127.0.0.1:{PORT}"}
EXT_ORIGIN = "chrome-extension://abcdefghijklmnop"
ROOT = "/api/application-attempts"
PDF = b"%PDF-1.5 staged"
LEVER = "https://jobs.lever.co/example/0b1c2d3e"
GREENHOUSE = "https://boards.greenhouse.io/example/jobs/4012345"
ASHBY = "https://jobs.ashbyhq.com/example/9f8e7d6c"


@pytest.fixture
def client(home, sample_tex: str) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, agent_enabled=True, port=PORT), compiler=lambda tex: PDF, rewriter=None)
    return TestClient(app, base_url=UI["Origin"])


@pytest.fixture
def ext(client: TestClient) -> dict[str, str]:
    token = client.post("/api/extension/pair", json={}, headers=UI).json()["token"]
    return {"Authorization": f"Bearer {token}", "Origin": EXT_ORIGIN}


def stage(client: TestClient, url: str, role: str = "Analyst") -> dict:
    staged = client.post(ROOT, json={"company": "Example", "role": role, "job_url": url, "posting": "Python and SQL"}, headers=UI)
    assert staged.status_code == 201, staged.text
    return staged.json()


def match(client: TestClient, ext: dict[str, str], url: str):
    return client.get("/api/ext/attempts/match", params={"url": url}, headers=ext)


@pytest.mark.parametrize("url", [LEVER, GREENHOUSE, ASHBY])
def test_match_finds_the_attempt_for_exactly_this_job(client, ext, url):
    staged = stage(client, url)
    found = match(client, ext, url)
    assert found.status_code == 200
    assert found.json() == {"match": {
        "id": staged["id"], "generation": 1, "manifest_sha256": staged["manifest_sha256"],
        "company": "Example", "role": "Analyst", "has_letter": False,
    }}


def test_match_uses_the_job_key_not_the_literal_link(client, ext):
    staged = stage(client, LEVER)
    assert match(client, ext, f"{LEVER}/apply?utm_source=x").json()["match"]["id"] == staged["id"]


def test_match_ignores_other_jobs(client, ext):
    stage(client, LEVER)
    for other in ("https://jobs.lever.co/example/ffffffff", "https://jobs.lever.co/other/0b1c2d3e", GREENHOUSE):
        assert match(client, ext, other).json() == {"match": None}


def test_embed_query_parameter_is_not_authority_to_attach(client, ext):
    stage(client, GREENHOUSE)
    assert match(client, ext, "https://jobs.lever.co/other/1/thanks?gh_jid=4012345").json() == {"match": None}


def test_cancelled_attempt_is_neither_matched_nor_listed(client, ext):
    staged = stage(client, LEVER)
    cancel = {"decision": "cancelled", "generation": 1, "manifest_sha256": staged["manifest_sha256"]}
    assert client.post(f"{ROOT}/{staged['id']}/resolve", json=cancel, headers=UI).status_code == 200
    assert match(client, ext, LEVER).json() == {"match": None}
    assert client.get("/api/ext/attempts", headers=ext).json() == {"attempts": []}


def test_list_shows_attachable_attempts_without_frozen_inputs(client, ext):
    first, second = stage(client, LEVER), stage(client, GREENHOUSE)
    listed = client.get("/api/ext/attempts", headers=ext).json()["attempts"]
    assert [a["id"] for a in listed] == [second["id"], first["id"]]
    assert all("frozen" not in a and "posting" not in a["manifest"] for a in listed)


@pytest.mark.parametrize("url", [
    "https://user:secret@jobs.lever.co/example/0b1c2d3e",
    "https://jobs.lever.co\\@evil.example/example/0b1c2d3e",
    "https://jobs.lever.co/example/0b1c\n2d3e",
    "https://jobs.lever.co/example/\x00",
    "javascript:alert(1)",
    "file:///C:/Windows/win.ini",
    "https://jobs.lever.co:99999/example/0b1c2d3e",
    "",
])
def test_hostile_urls_are_refused(client, ext, url):
    assert match(client, ext, url).status_code == 422


def test_overlong_url_is_refused(client, ext):
    assert match(client, ext, LEVER + "/" + "a" * 2000).status_code == 422


def test_match_never_resolves_the_url(client, ext, monkeypatch):
    staged = stage(client, LEVER)

    def no_lookup(*args, **kwargs):
        raise AssertionError("job matching must not resolve hosts")

    monkeypatch.setattr(socket, "getaddrinfo", no_lookup)
    assert match(client, ext, LEVER).json()["match"]["id"] == staged["id"]
    assert match(client, ext, "https://careers.example.invalid/jobs/1").json() == {"match": None}


def test_staged_pdf_is_the_one_in_the_manifest(client, ext):
    staged = stage(client, LEVER)
    base = f"/api/ext/attempts/{staged['id']}/generations/1"
    resume = client.get(f"{base}/resume.pdf", headers=ext)
    assert resume.status_code == 200 and resume.headers["content-type"] == "application/pdf"
    assert hashlib.sha256(resume.content).hexdigest() == staged["manifest"]["resume"]["sha256"]
    assert client.get(f"{base}/letter.pdf", headers=ext).status_code == 404
    assert client.get(f"/api/ext/attempts/{staged['id']}/generations/2/resume.pdf", headers=ext).status_code == 404


@pytest.mark.parametrize("path", [
    f"/api/ext/attempts/a_{'0' * 32}/generations/0/resume.pdf",
    "/api/ext/attempts/a_nothex/generations/1/resume.pdf",
    f"/api/ext/attempts/a_{'0' * 32}/generations/1/tex.pdf",
])
def test_pdf_path_is_validated(client, ext, path):
    assert client.get(path, headers=ext).status_code == 422


def test_unknown_attempt_pdf_is_404(client, ext):
    assert client.get(f"/api/ext/attempts/a_{'0' * 32}/generations/1/resume.pdf", headers=ext).status_code == 404


@pytest.mark.parametrize("path", [
    f"/api/ext/attempts/match?url={LEVER}",
    "/api/ext/attempts",
    "/api/ext/attempts/{id}/generations/1/resume.pdf",
])
def test_routes_need_the_extension_token(client, ext, path):
    path = path.replace("{id}", stage(client, LEVER)["id"])
    assert client.get(path).status_code == 401
    assert client.get(path, headers={"X-Tailor-Client": "ui"}).status_code == 401
    assert client.get(path, headers=UI).status_code == 403  # the app's own Origin is not an extension's
    assert client.get(path, headers=ext).status_code == 200


# -- "I submitted this" from the extension -------------------------------------------------------


def confirm(client: TestClient, ext: dict[str, str], staged: dict, **changes):
    body = {"generation": staged["generation"], "manifest_sha256": staged["manifest_sha256"], "decision": "submitted",
            "url": LEVER, "document_id": "test-document", "review_token": staged.get("review_token", "0" * 64), **changes}
    return client.post(f"/api/ext/attempts/{staged['id']}/confirm", json=body, headers=ext)


def approve(client, ext, staged, url=LEVER):
    reply = client.post(f"/api/ext/attempts/{staged['id']}/approve", headers=ext, json={
        "generation": staged["generation"], "manifest_sha256": staged["manifest_sha256"],
        "decision": "approve_for_manual_submission", "url": url, "document_id": "test-document",
    })
    if reply.is_success:
        staged["review_token"] = reply.json()["review_token"]
    return reply


def test_extension_requires_review_of_the_exact_requisition(client, ext):
    staged = stage(client, LEVER)
    assert confirm(client, ext, staged).status_code == 409
    assert approve(client, ext, staged, LEVER.rsplit("/", 1)[0] + "/different").status_code == 409
    assert client.get("/api/applications", headers=UI).json()["applications"] == []


def test_confirm_archives_exactly_the_attached_generation(client, ext):
    staged = stage(client, LEVER)
    assert approve(client, ext, staged).status_code == 200
    assert confirm(client, ext, staged, document_id="different-document").status_code == 409
    done = confirm(client, ext, staged)
    assert done.status_code == 200, done.text
    body = done.json()
    assert body["attempt"]["state"] == "applied"
    records = client.get("/api/applications", headers=UI).json()["applications"]
    assert records[0]["document_evidence"] == "browser_reviewed"
    assert [r["id"] for r in records] == [body["record"]["id"]]
    archived = client.get(f"/api/applications/{body['record']['id']}/resume.pdf", headers=UI)
    assert hashlib.sha256(archived.content).hexdigest() == staged["manifest"]["resume"]["sha256"]
    # Once applied the job is no longer offered for filling.
    assert match(client, ext, LEVER).json() == {"match": None}


def test_confirm_again_changes_nothing(client, ext):
    staged = stage(client, LEVER)
    assert approve(client, ext, staged).status_code == 200
    first = confirm(client, ext, staged).json()
    again = confirm(client, ext, staged)
    assert again.status_code == 200
    assert again.json()["record"] == first["record"] and again.json()["attempt"]["state"] == "applied"
    assert len(client.get("/api/applications", headers=UI).json()["applications"]) == 1


def test_confirm_notes_profile_drift_instead_of_refusing(client, ext, home, sample_tex):
    staged = stage(client, LEVER)
    assert approve(client, ext, staged).status_code == 200
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-12-01"))  # edited after review
    review = {"generation": 1, "manifest_sha256": staged["manifest_sha256"], "decision": "approve_for_manual_submission"}
    assert client.post(f"{ROOT}/{staged['id']}/approve", json=review, headers=UI).status_code == 409  # drift is real
    done = confirm(client, ext, staged, note="sent from the form")
    assert done.status_code == 200, done.text
    attempt_id = staged["id"]
    with connect(home / "tailor.db") as conn:  # the note isn't in any response
        note = conn.execute("SELECT confirmation_note FROM application_attempts WHERE id = ?", (attempt_id,)).fetchone()[0]
    assert note.endswith("sent from the form | warning: profile changed since staging")


def test_confirm_refuses_documents_from_an_earlier_generation(client, ext):
    staged = stage(client, LEVER)
    job = {"company": "Example", "role": "Analyst", "job_url": LEVER, "posting": "Python and SQL", "previous_generation": 1}
    assert client.post(f"{ROOT}/{staged['id']}/restage", json=job, headers=UI).status_code == 201
    refused = confirm(client, ext, staged)
    assert refused.status_code == 409
    assert "valid review" in refused.json()["detail"]
    assert client.get("/api/applications", headers=UI).json()["applications"] == []


def test_confirm_refuses_a_wrong_digest(client, ext):
    staged = stage(client, LEVER)
    assert confirm(client, ext, staged, manifest_sha256="0" * 64).status_code == 409


def test_confirm_refuses_a_cancelled_attempt(client, ext):
    staged = stage(client, LEVER)
    cancel = {"decision": "cancelled", "generation": 1, "manifest_sha256": staged["manifest_sha256"]}
    client.post(f"{ROOT}/{staged['id']}/resolve", json=cancel, headers=UI)
    assert confirm(client, ext, staged).status_code == 409


def test_confirm_body_is_strict(client, ext):
    staged = stage(client, LEVER)
    assert confirm(client, ext, staged, decision="approve_for_manual_submission").status_code == 422
    assert confirm(client, ext, staged, state="applied").status_code == 422


def test_legacy_confirmation_payload_fails_closed(client, ext):
    staged = stage(client, LEVER)
    body = {"generation": 1, "manifest_sha256": staged["manifest_sha256"], "decision": "submitted"}
    path = f"/api/ext/attempts/{staged['id']}/confirm"
    assert client.post(path, json=body, headers=ext).status_code == 422
    assert client.get(f"{ROOT}/{staged['id']}", headers=UI).json()["state"] == staged["state"]
    assert client.get("/api/applications", headers=UI).json()["applications"] == []


def test_confirm_needs_the_extension_token(client, ext):
    staged = stage(client, LEVER)
    body = {"generation": 1, "manifest_sha256": staged["manifest_sha256"], "decision": "submitted"}
    path = f"/api/ext/attempts/{staged['id']}/confirm"
    assert client.post(path, json=body).status_code == 401
    assert client.post(path, json=body, headers={"X-Tailor-Client": "ui"}).status_code == 401
    assert client.post(path, json=body, headers=UI).status_code == 403
    agent = client.post("/api/agent/pair", json={}, headers=UI).json()["token"]
    assert client.post(path, json=body, headers={"Authorization": f"Bearer {agent}"}).status_code in {401, 403}
    assert client.get("/api/applications", headers=UI).json()["applications"] == []
