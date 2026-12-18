"""POST /api/queue/{id}/outcome: blocked or failed, never applied, and never once a submission may have happened."""

import sqlite3
from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.export.store import connect, transaction
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore
from app.to_apply.store import JobQueue, QueueConflict

BASE = "http://127.0.0.1:8417"
UI = {"X-Tailor-Client": "ui", "Origin": BASE}
JOB = {"company": "Example", "role": "Analyst", "job_url": "https://jobs.lever.co/example/abc", "posting": "Python and SQL"}


@pytest.fixture
def client(home, sample_tex) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, agent_enabled=True, port=8417), compiler=lambda tex: b"%PDF-1.5 outcome", rewriter=None)
    return TestClient(app, base_url=BASE)


def queued(client) -> str:
    item = client.post("/api/queue", json={"posting": JOB["posting"], "company": "Example", "role": "Analyst",
                                           "job_url": JOB["job_url"]}, headers=UI)
    assert item.status_code == 201, item.text
    return item.json()["id"]


def apply_columns(home, item_id: str) -> tuple:
    with closing(sqlite3.connect(home / "tailor.db")) as conn:
        return conn.execute("SELECT apply_status, apply_note FROM queue WHERE id = ?", (item_id,)).fetchone()


def outcome(client, item_id: str, body: dict, headers=UI):
    return client.post(f"/api/queue/{item_id}/outcome", json=body, headers=headers)


# -- what may be recorded ---------------------------------------------------------------------


def test_blocked_with_a_reason_is_recorded_and_listed(client, home):
    item_id = queued(client)
    done = outcome(client, item_id, {"outcome": "blocked", "note": "  posting taken down  "})
    assert done.status_code == 200, done.text
    assert (done.json()["apply_status"], done.json()["apply_note"]) == ("blocked", "posting taken down")
    assert apply_columns(home, item_id) == ("blocked", "posting taken down")
    listed = next(i for i in client.get("/api/queue", headers=UI).json()["items"] if i["id"] == item_id)
    assert (listed["apply_status"], listed["apply_note"]) == ("blocked", "posting taken down")
    assert client.get(f"/api/queue/{item_id}", headers=UI).json()["apply_status"] == "blocked"


def test_failed_needs_no_reason_and_replaces_blocked(client, home):
    item_id = queued(client)
    assert outcome(client, item_id, {"outcome": "blocked", "note": "login wall"}).status_code == 200
    assert outcome(client, item_id, {"outcome": "failed"}).status_code == 200
    assert apply_columns(home, item_id) == ("failed", None)


@pytest.mark.parametrize("body", [
    {"outcome": "applied"},
    {"outcome": "applied", "note": "I did it"},
    {"outcome": "blocked"},
    {"outcome": "blocked", "note": "   "},
    {"outcome": "blocked", "note": "x" * 501},
    {"outcome": "blocked", "note": "two\nlines"},
    {"outcome": "staged"},
    {"outcome": None},
    {},
    {"outcome": "failed", "apply_status": "applied"},
])
def test_bad_outcomes_are_refused_and_change_nothing(client, home, body):
    item_id = queued(client)
    assert outcome(client, item_id, body).status_code == 422
    assert apply_columns(home, item_id) == (None, None)


def test_unknown_job_is_not_found(client):
    assert outcome(client, "q_doesnotexist", {"outcome": "failed"}).status_code == 404


# -- when it is refused -----------------------------------------------------------------------


def test_refused_once_the_job_is_recorded(client, home):
    item_id = queued(client)
    assert client.post("/api/applications", json={**JOB, "queue_id": item_id}, headers=UI).status_code == 201
    refused = outcome(client, item_id, {"outcome": "failed"})
    assert refused.status_code == 409
    assert apply_columns(home, item_id) == ("applied", None)


def test_allowed_while_the_attempt_is_only_staged_or_was_cancelled(client, home):
    item_id = queued(client)
    staged = client.post("/api/application-attempts", json={**JOB, "queue_id": item_id}, headers=UI)
    assert staged.status_code == 201, staged.text
    assert outcome(client, item_id, {"outcome": "blocked", "note": "closed"}).status_code == 200
    attempt = staged.json()
    cancel = {"decision": "cancelled", "generation": 1, "manifest_sha256": attempt["manifest_sha256"]}
    assert client.post(f"/api/application-attempts/{attempt['id']}/resolve", json=cancel, headers=UI).status_code == 200
    assert outcome(client, item_id, {"outcome": "failed"}).status_code == 200


def test_refused_once_the_attempt_is_approved(client, home):
    item_id = queued(client)
    attempt = client.post("/api/application-attempts", json={**JOB, "queue_id": item_id}, headers=UI).json()
    approve = {"decision": "approve_for_manual_submission", "generation": 1, "manifest_sha256": attempt["manifest_sha256"]}
    approved = client.post(f"/api/application-attempts/{attempt['id']}/approve", json=approve, headers=UI)
    assert approved.status_code == 200, approved.text
    assert outcome(client, item_id, {"outcome": "failed"}).status_code == 409
    assert apply_columns(home, item_id) == (None, None)


def _attempt_in(home, item_id: str, state: str) -> None:
    """An attempt for the queued job, written straight into ``state`` (with the columns it requires)."""
    with connect(home / "tailor.db") as conn, transaction(conn):
        pk = None
        if state == "applied":
            pk = conn.execute(
                "INSERT INTO applications (id, date, company, role, created_at, profile_version, pdf_filename, "
                "pdf_title, pdf_sha256) VALUES ('app-1', '2026-11-01', 'Example', 'Analyst', '2026-11-01', 'p', "
                "'r.pdf', 'R', ?)", ("0" * 64,),
            ).lastrowid
        approved = state != "staged"
        confirmed = state in {"confirmed_pending_archive", "applied"}
        conn.execute(
            "INSERT INTO application_attempts (id, job_key, queue_id, state, generation, created_at, approved_at, "
            "review_digest, approved_generation, confirmed_at, archive_id, application_pk) "
            "VALUES (?, 'manual:example:analyst', ?, ?, 1, '2026-11-01', ?, ?, ?, ?, ?, ?)",
            (f"a_{state}", item_id, state, "2026-11-01" if approved else None, "d" if approved else None,
             1 if approved else None, "2026-11-02" if confirmed else None, "app-1" if confirmed else None, pk),
        )


@pytest.mark.parametrize(("state", "allowed"), [
    ("staged", True),
    ("awaiting_confirmation", False),
    ("submission_unknown", False),
    ("confirmed_pending_archive", False),
    ("applied", False),
])
def test_outcome_by_attempt_state(home, client, state, allowed):
    item_id = queued(client)
    _attempt_in(home, item_id, state)
    queue = JobQueue(home)
    if allowed:
        assert queue.set_outcome(item_id, "failed", None).apply_status == "failed"
    else:
        with pytest.raises(QueueConflict):
            queue.set_outcome(item_id, "failed", None)
        assert apply_columns(home, item_id) == (None, None)


def test_the_store_refuses_applied_and_a_blocked_without_reason(home, client):
    item_id = queued(client)
    with pytest.raises(ValueError):
        JobQueue(home).set_outcome(item_id, "applied", None)
    with pytest.raises(ValueError):
        JobQueue(home).set_outcome(item_id, "blocked", None)
    assert apply_columns(home, item_id) == (None, None)


# -- nothing else writes the outcome ----------------------------------------------------------


def test_editing_and_preparing_the_job_keep_its_outcome(client, home):
    item_id = queued(client)
    assert outcome(client, item_id, {"outcome": "blocked", "note": "login wall"}).status_code == 200
    assert client.put(f"/api/queue/{item_id}", json={"role": "Data Analyst", "posting": "New text"}, headers=UI).status_code == 200
    assert client.put(f"/api/queue/{item_id}", json={"apply_status": "applied"}, headers=UI).status_code == 422
    assert client.post(f"/api/queue/{item_id}/prepare", json={}, headers=UI).status_code == 202
    queue = JobQueue(home)
    queue.set_prep(item_id, "ready", {"notes": []})
    queue.update(item_id, {"apply_status": "applied", "apply_note": None, "company": "Initech"})  # unknown keys ignored
    assert apply_columns(home, item_id) == ("blocked", "login wall")


# -- the agent --------------------------------------------------------------------------------


def test_the_agent_may_record_blocked_or_failed_but_never_applied(client, home):
    token = client.post("/api/agent/pair", json={}, headers=UI).json()["token"]
    agent = {"Authorization": f"Bearer {token}"}
    item_id = queued(client)
    assert outcome(client, item_id, {"outcome": "blocked", "note": "posting closed"}, agent).status_code == 200
    assert outcome(client, item_id, {"outcome": "applied"}, agent).status_code == 422
    assert apply_columns(home, item_id) == ("blocked", "posting closed")
