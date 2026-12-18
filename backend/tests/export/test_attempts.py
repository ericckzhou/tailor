"""The submission fact is separate from generating documents or opening a tab."""

import hashlib
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing

from fastapi.testclient import TestClient
import pytest

from app.core.config import Settings
from app.export.identity import job_key
from app.export.store import connect, transaction
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore

ROOT = "/api/application-attempts"
UI = {"X-Tailor-Client": "ui", "Origin": "http://127.0.0.1:8417"}
JOB = {"company": "Example", "role": "Analyst", "job_url": "https://jobs.lever.co/example/abc", "posting": "Python and SQL"}


@pytest.fixture
def client(home, sample_tex):
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, agent_enabled=True, port=8417), compiler=lambda tex: b"%PDF-1.5 stage", rewriter=None)
    return TestClient(app, base_url=UI["Origin"])


def test_stage_does_not_archive(client, home):
    staged = client.post(ROOT, json=JOB, headers=UI)
    assert staged.status_code == 201, staged.text
    body = staged.json()
    assert body["state"] == "staged"
    assert client.get("/api/applications").json() == {"applications": []}
    assert not (home / "applications").exists()
    assert client.post(f"{ROOT}/{body['id']}/finalize", json={}, headers=UI).status_code == 409

    with closing(sqlite3.connect(home / "tailor.db")) as conn:
        assert conn.execute("SELECT COUNT(*) FROM applications").fetchone()[0] == 0


def queued(client) -> str:
    return client.post("/api/queue", json={"posting": JOB["posting"], "company": "Example", "role": "Analyst"}, headers=UI).json()["id"]


def apply_status(home, queue_id: str) -> str | None:
    with closing(sqlite3.connect(home / "tailor.db")) as conn:
        return conn.execute("SELECT apply_status FROM queue WHERE id = ?", (queue_id,)).fetchone()[0]


def test_recording_an_application_marks_the_queue_item_applied(client, home):
    queue_id = queued(client)
    created = client.post("/api/applications", json={**JOB, "queue_id": queue_id}, headers=UI)
    assert created.status_code == 201, created.text
    item = client.get(f"/api/queue/{queue_id}", headers=UI).json()
    assert item["application_id"] == created.json()["id"] and item["applied_at"]
    assert apply_status(home, queue_id) == "applied"


def test_recording_is_refused_while_an_attempt_holds_the_job(client):
    staged = client.post(ROOT, json=JOB, headers=UI)
    assert staged.status_code == 201, staged.text
    refused = client.post("/api/applications", json=JOB, headers=UI)
    assert refused.status_code == 409 and staged.json()["id"] in refused.json()["detail"]
    assert client.get("/api/applications").json() == {"applications": []}


def test_recording_is_refused_while_an_attempt_holds_the_queue_item(client):
    queue_id = queued(client)
    assert client.post(ROOT, json={**JOB, "queue_id": queue_id}, headers=UI).status_code == 201
    other = {**JOB, "job_url": "https://jobs.lever.co/example/other", "queue_id": queue_id}
    assert client.post("/api/applications", json=other, headers=UI).status_code == 409


def test_recording_is_allowed_once_the_attempt_is_cancelled(client):
    staged = client.post(ROOT, json=JOB, headers=UI).json()
    cancel = {"decision": "cancelled", "generation": staged["generation"], "manifest_sha256": staged["manifest_sha256"]}
    assert client.post(f"{ROOT}/{staged['id']}/resolve", json=cancel, headers=UI).status_code == 200
    assert client.post("/api/applications", json=JOB, headers=UI).status_code == 201


def test_an_attempt_staged_while_recording_compiles_wins(home, sample_tex):
    """The check runs inside the archive's write: an attempt that commits mid-compile is still seen."""
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))

    def compiler(tex: str) -> bytes:
        # Simulates a stage committing between the record's render and its archive write.
        with connect(home / "tailor.db") as conn, transaction(conn):
            conn.execute(
                "INSERT INTO application_attempts (id, job_key, queue_id, state, generation, created_at) "
                "VALUES (?, ?, NULL, 'staged', 1, '2026-12-16T00:00:00')",
                (f"a_{'1' * 32}", job_key(JOB["job_url"], JOB["company"], JOB["role"])),
            )
        return b"%PDF-1.5 record"

    client = TestClient(create_app(Settings(home=home, port=8417), compiler=compiler, rewriter=None), base_url=UI["Origin"])
    refused = client.post("/api/applications", json=JOB, headers=UI)
    assert refused.status_code == 409 and f"a_{'1' * 32}" in refused.json()["detail"]
    with closing(sqlite3.connect(home / "tailor.db")) as conn:
        assert conn.execute("SELECT COUNT(*) FROM applications").fetchone()[0] == 0
    assert [p.name for p in (home / "applications").iterdir()] == []


def test_staging_after_recording_is_refused(client):
    queue_id = queued(client)
    assert client.post("/api/applications", json={**JOB, "queue_id": queue_id}, headers=UI).status_code == 201
    assert client.post(ROOT, json=JOB, headers=UI).status_code == 409
    other = {**JOB, "job_url": "https://jobs.lever.co/example/other", "queue_id": queue_id}
    assert client.post(ROOT, json=other, headers=UI).status_code == 409
    assert client.get(ROOT, headers=UI).json() == {"attempts": []}


def test_concurrent_record_and_stage_claim_the_job_once(home, sample_tex):
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    both_compiling = threading.Barrier(2)

    def compiler(tex: str) -> bytes:
        both_compiling.wait(timeout=10)  # both requests are past every earlier check
        return b"%PDF-1.5 race"

    client = TestClient(create_app(Settings(home=home, port=8417), compiler=compiler, rewriter=None), base_url=UI["Origin"])
    with ThreadPoolExecutor(2) as pool:
        record = pool.submit(client.post, "/api/applications", json=JOB, headers=UI)
        stage = pool.submit(client.post, ROOT, json=JOB, headers=UI)
        statuses = sorted([record.result().status_code, stage.result().status_code])
    assert statuses == [201, 409]
    with closing(sqlite3.connect(home / "tailor.db")) as conn:
        applications = conn.execute("SELECT COUNT(*) FROM applications").fetchone()[0]
        live = conn.execute("SELECT COUNT(*) FROM application_attempts WHERE state = 'staged'").fetchone()[0]
    assert applications + live == 1


# -- recording the same job twice --------------------------------------------------------------


def applications_count(home) -> int:
    with closing(sqlite3.connect(home / "tailor.db")) as conn:
        return conn.execute("SELECT COUNT(*) FROM applications").fetchone()[0]


@pytest.mark.parametrize("again", [
    JOB,
    {**JOB, "job_url": "https://jobs.lever.co/example/abc/apply"},  # the same Lever job, its apply page
    {**JOB, "company": "EXAMPLE", "role": "analyst", "date": "2026-12-01"},  # same link, other names and day
])
def test_recording_the_same_job_twice_is_refused(client, home, again):
    first = client.post("/api/applications", json=JOB, headers=UI)
    assert first.status_code == 201, first.text
    refused = client.post("/api/applications", json=again, headers=UI)
    assert refused.status_code == 409 and first.json()["id"] in refused.json()["detail"]
    assert applications_count(home) == 1
    assert sorted(p.name for p in (home / "applications").iterdir()) == [f"{first.json()['id']}.pdf"]


def test_recording_without_a_link_matches_by_company_and_role(client, home):
    no_link = {**JOB, "job_url": None}
    assert client.post("/api/applications", json=no_link, headers=UI).status_code == 201
    assert client.post("/api/applications", json={**no_link, "role": "  analyst "}, headers=UI).status_code == 409
    assert client.post("/api/applications", json=JOB, headers=UI).status_code == 409  # a link now; the names still match
    assert client.post("/api/applications", json={**no_link, "role": "Senior Analyst"}, headers=UI).status_code == 201
    assert applications_count(home) == 2


def test_other_jobs_at_the_same_company_can_be_recorded(client, home):
    assert client.post("/api/applications", json=JOB, headers=UI).status_code == 201
    other = {**JOB, "job_url": "https://jobs.lever.co/example/def"}  # same names, another posting
    assert client.post("/api/applications", json=other, headers=UI).status_code == 201
    assert applications_count(home) == 2


def test_a_deleted_record_can_be_recorded_again(client, home):
    first = client.post("/api/applications", json=JOB, headers=UI).json()
    assert client.post(f"/api/applications/{first['id']}/remove", json={}, headers=UI).status_code == 200
    assert client.post("/api/applications", json=JOB, headers=UI).status_code == 201


def test_a_job_applied_through_an_attempt_cannot_also_be_recorded(client, home):
    attempt = client.post(ROOT, json=JOB, headers=UI).json()
    binding = {"generation": 1, "manifest_sha256": attempt["manifest_sha256"]}
    assert client.post(f"{ROOT}/{attempt['id']}/approve", json={**binding, "decision": "approve_for_manual_submission"}, headers=UI).status_code == 200
    assert client.post(f"{ROOT}/{attempt['id']}/confirm", json={**binding, "decision": "submitted"}, headers=UI).status_code == 200
    assert client.post("/api/applications", json={**JOB, "job_url": None}, headers=UI).status_code == 409
    assert client.post("/api/applications", json=JOB, headers=UI).status_code == 409
    assert applications_count(home) == 1


def test_a_queued_job_is_recorded_once(client, home):
    queue_id = queued(client)
    first = client.post("/api/applications", json={**JOB, "queue_id": queue_id}, headers=UI).json()
    other = {**JOB, "job_url": "https://jobs.lever.co/example/def", "queue_id": queue_id}
    refused = client.post("/api/applications", json=other, headers=UI)
    assert refused.status_code == 409 and first["id"] in refused.json()["detail"]
    assert client.get(f"/api/queue/{queue_id}", headers=UI).json()["application_id"] == first["id"]
    assert applications_count(home) == 1


def test_concurrent_records_of_one_job_keep_one(home, sample_tex):
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    both_compiling = threading.Barrier(2)

    def compiler(tex: str) -> bytes:
        both_compiling.wait(timeout=10)
        return b"%PDF-1.5 race"

    client = TestClient(create_app(Settings(home=home, port=8417), compiler=compiler, rewriter=None), base_url=UI["Origin"])
    with ThreadPoolExecutor(2) as pool:
        results = [pool.submit(client.post, "/api/applications", json=JOB, headers=UI) for _ in range(2)]
        statuses = sorted(r.result().status_code for r in results)
    assert statuses == [201, 409]
    assert applications_count(home) == 1
    assert len(list((home / "applications").iterdir())) == 1


# -- possible duplicates at staging ------------------------------------------------------------


def test_staging_warns_of_similar_earlier_applications(client):
    earlier = client.post("/api/applications", json={**JOB, "job_url": "https://jobs.lever.co/example/old"}, headers=UI).json()
    staged = client.post(ROOT, json={**JOB, "role": "Senior Analyst"}, headers=UI)
    assert staged.status_code == 201, staged.text
    assert staged.json()["possible_duplicates"] == [
        {"id": earlier["id"], "company": "Example", "role": "Analyst", "date": earlier["date"]}
    ]
    other = client.post(ROOT, json={**JOB, "company": "Initech", "job_url": "https://jobs.lever.co/initech/x"}, headers=UI)
    assert other.json()["possible_duplicates"] == []


# -- purging abandoned attempts ----------------------------------------------------------------


def generations(home, attempt_id: str) -> int:
    with closing(sqlite3.connect(home / "tailor.db")) as conn:
        return conn.execute("SELECT COUNT(*) FROM application_generations WHERE attempt_id = ?", (attempt_id,)).fetchone()[0]


def test_purging_a_cancelled_attempt_deletes_its_documents_and_keeps_the_row(client, home):
    attempt = client.post(ROOT, json=JOB, headers=UI).json()
    cancel = {"decision": "cancelled", "generation": 1, "manifest_sha256": attempt["manifest_sha256"]}
    assert client.post(f"{ROOT}/{attempt['id']}/resolve", json=cancel, headers=UI).status_code == 200
    purged = client.post(f"{ROOT}/{attempt['id']}/purge", json={}, headers=UI)
    assert purged.status_code == 200, purged.text
    assert purged.json()["state"] == "cancelled" and purged.json()["purged"] is True
    assert generations(home, attempt["id"]) == 0
    assert client.get(f"{ROOT}/{attempt['id']}/generations/1/resume.pdf", headers=UI).status_code == 404
    assert client.post(f"{ROOT}/{attempt['id']}/purge", json={}, headers=UI).status_code == 200  # again: nothing to do
    assert client.get(f"{ROOT}/{attempt['id']}", headers=UI).json()["state"] == "cancelled"


def test_purging_a_live_or_applied_attempt_is_refused(client, home):
    attempt = client.post(ROOT, json=JOB, headers=UI).json()
    assert client.post(f"{ROOT}/{attempt['id']}/purge", json={}, headers=UI).status_code == 409
    binding = {"generation": 1, "manifest_sha256": attempt["manifest_sha256"]}
    client.post(f"{ROOT}/{attempt['id']}/approve", json={**binding, "decision": "approve_for_manual_submission"}, headers=UI)
    assert client.post(f"{ROOT}/{attempt['id']}/purge", json={}, headers=UI).status_code == 409
    assert client.post(f"{ROOT}/{attempt['id']}/confirm", json={**binding, "decision": "submitted"}, headers=UI).status_code == 200
    assert client.post(f"{ROOT}/{attempt['id']}/purge", json={}, headers=UI).status_code == 409
    assert generations(home, attempt["id"]) == 1


def test_purging_needs_the_ui_origin(client, home):
    attempt = client.post(ROOT, json=JOB, headers=UI).json()
    cancel = {"decision": "cancelled", "generation": 1, "manifest_sha256": attempt["manifest_sha256"]}
    client.post(f"{ROOT}/{attempt['id']}/resolve", json=cancel, headers=UI)
    assert client.post(f"{ROOT}/{attempt['id']}/purge", json={}, headers={"X-Tailor-Client": "ui"}).status_code == 403
    assert generations(home, attempt["id"]) == 1


# -- confirming from Tailor that a staged application was sent --------------------------------------


def _confirm(client, attempt, **changes):
    body = {"generation": attempt["generation"], "manifest_sha256": attempt["manifest_sha256"], "decision": "submitted", **changes}
    return client.post(f"{ROOT}/{attempt['id']}/confirm", json=body, headers=UI)


def _note(home, attempt_id):
    with closing(sqlite3.connect(home / "tailor.db")) as conn:
        return conn.execute("SELECT confirmation_note FROM application_attempts WHERE id = ?", (attempt_id,)).fetchone()[0]


def test_confirming_a_staged_attempt_archives_it_and_notes_profile_drift(client, home, sample_tex):
    attempt = client.post(ROOT, json=JOB, headers=UI).json()
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-12-01"))  # edited after it was sent
    review = {"generation": 1, "manifest_sha256": attempt["manifest_sha256"], "decision": "approve_for_manual_submission"}
    # Before sending, approval still refuses a staged version the profile has moved on from.
    assert client.post(f"{ROOT}/{attempt['id']}/approve", json=review, headers=UI).status_code == 409
    done = _confirm(client, attempt)
    assert done.status_code == 200, done.text
    assert done.json()["attempt"]["state"] == "applied"
    archived = client.get(f"/api/applications/{done.json()['record']['id']}/resume.pdf", headers=UI)
    assert hashlib.sha256(archived.content).hexdigest() == attempt["manifest"]["resume"]["sha256"]
    assert _note(home, attempt["id"]) == "warning: profile changed since staging"
    assert applications_count(home) == 1


def test_confirming_a_staged_attempt_without_drift_records_no_warning(client, home):
    attempt = client.post(ROOT, json=JOB, headers=UI).json()
    assert _confirm(client, attempt, note="sent by hand").status_code == 200
    assert _note(home, attempt["id"]) == "sent by hand"
    assert _confirm(client, attempt).status_code == 200  # again: nothing changes
    assert applications_count(home) == 1


def test_confirming_still_binds_the_exact_version(client, home):
    attempt = client.post(ROOT, json=JOB, headers=UI).json()
    assert _confirm(client, attempt, manifest_sha256="0" * 64).status_code == 409
    restaged = client.post(f"{ROOT}/{attempt['id']}/restage", json={**JOB, "previous_generation": 1}, headers=UI)
    assert restaged.status_code == 201
    assert _confirm(client, attempt).status_code == 409  # generation 1 is no longer the one held
    assert applications_count(home) == 0


def test_confirming_needs_the_ui_origin_and_never_the_agent(client, home):
    attempt = client.post(ROOT, json=JOB, headers=UI).json()
    body = {"generation": 1, "manifest_sha256": attempt["manifest_sha256"], "decision": "submitted"}
    path = f"{ROOT}/{attempt['id']}/confirm"
    assert client.post(path, json=body, headers={"X-Tailor-Client": "ui"}).status_code == 403
    token = client.post("/api/agent/pair", json={}, headers=UI).json()["token"]
    assert client.post(path, json=body, headers={"Authorization": f"Bearer {token}"}).status_code == 403
    assert applications_count(home) == 0


def test_a_cancelled_attempt_cannot_be_confirmed(client, home):
    attempt = client.post(ROOT, json=JOB, headers=UI).json()
    binding = {"generation": 1, "manifest_sha256": attempt["manifest_sha256"]}
    assert client.post(f"{ROOT}/{attempt['id']}/resolve", json={**binding, "decision": "cancelled"}, headers=UI).status_code == 200
    assert _confirm(client, attempt).status_code == 409

def test_queue_cannot_strand_confirmed_attempt(client, monkeypatch):
    queue_id = queued(client)
    queue_url = f"/api/queue/{queue_id}"
    attempt = client.post(ROOT, json={**JOB, "queue_id": queue_id}, headers=UI).json()
    attempt_url = f"{ROOT}/{attempt['id']}"

    def unavailable(*args):
        raise OSError("archive temporarily unavailable")

    with monkeypatch.context() as fault:
        fault.setattr("app.export.attempts._publish", unavailable)
        assert _confirm(client, attempt).status_code == 503
    assert client.get(attempt_url).json()["state"] == "confirmed_pending_archive"
    assert client.post(f"{queue_url}/remove", json={}, headers=UI).status_code == 409
    assert client.put(queue_url, json={"role": "Different role"}, headers=UI).status_code == 409
    assert client.post(ROOT, json=JOB, headers=UI).status_code == 409
    first = client.post(f"{attempt_url}/finalize", json={}, headers=UI)
    again = client.post(f"{attempt_url}/finalize", json={}, headers=UI)
    assert first.status_code == again.status_code == 200
    assert first.json()["record"]["id"] == again.json()["record"]["id"]


def test_recover_confirmation_after_older_code_removed_queue(client, home, monkeypatch):
    queue_id = queued(client)
    attempt = client.post(ROOT, json={**JOB, "queue_id": queue_id}, headers=UI).json()

    def unavailable(*args):
        raise OSError("archive temporarily unavailable")

    with monkeypatch.context() as fault:
        fault.setattr("app.export.attempts._publish", unavailable)
        assert _confirm(client, attempt).status_code == 503
    with connect(home / "tailor.db") as conn, transaction(conn):
        conn.execute("DELETE FROM queue WHERE id = ?", (queue_id,))

    attempts = client.app.state.attempts
    attempts.recover()
    attempts.recover()
    assert client.get(f"{ROOT}/{attempt['id']}").json()["state"] == "applied"
    assert len(client.get("/api/applications").json()["applications"]) == 1
    assert client.post(ROOT, json=JOB, headers=UI).status_code == 409
