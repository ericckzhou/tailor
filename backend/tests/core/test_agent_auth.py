"""The agent's token: what it may call, what it may not, and that every route is classified.

The token guards against a mistaken agent step, not against a hostile program running as the
same user (see app.core.security).
"""

import json
import re

import pytest
from fastapi import HTTPException
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from starlette.requests import Request

from app.core.config import Settings
from app.core.security import AGENT_ALLOW, AGENT_DENY_DOCUMENTED, principal
from app.export import router as export_router
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore

PORT = 8417
BASE = f"http://127.0.0.1:{PORT}"
UI = {"X-Tailor-Client": "ui"}
JOB = {"company": "Example", "role": "Analyst", "job_url": "https://jobs.lever.co/example/abc", "posting": "Python and SQL"}
SAMPLES = {"attempt_id": "a_" + "0" * 32, "number": "1", "kind": "resume"}


@pytest.fixture
def app(home, sample_tex):
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    return create_app(Settings(home=home, agent_enabled=True, port=PORT), compiler=lambda tex: b"%PDF-1.5 agent", rewriter=None)


@pytest.fixture
def client(app) -> TestClient:
    return TestClient(app, base_url=BASE)


@pytest.fixture
def agent(client) -> dict[str, str]:
    paired = client.post("/api/agent/pair", json={}, headers=UI)
    assert paired.status_code == 200 and paired.json()["token"].startswith("tla_")
    return {"Authorization": f"Bearer {paired.json()['token']}"}


def concrete(path: str) -> str:
    return re.sub(r"\{(\w+)\}", lambda m: SAMPLES.get(m.group(1), "x1"), path)


def call(client: TestClient, method: str, path: str, headers: dict[str, str]):
    body = {} if method != "GET" else None
    return client.request(method, concrete(path), json=body, headers=headers)


def served_routes(app) -> set[tuple[str, str]]:
    def walk(routes, prefix=""):
        for route in routes:
            if hasattr(route, "original_router"):  # an included router (FastAPI >= 0.165)
                yield from walk(route.original_router.routes, prefix + route.include_context.prefix)
            elif isinstance(route, APIRoute):
                for method in route.methods - {"HEAD"}:
                    yield method, prefix + route.path

    return set(walk(app.routes))


# -- every route is classified -------------------------------------------------------------


def test_every_route_is_either_allowed_or_documented_as_denied(app):
    allowed = set(AGENT_ALLOW)
    assert not allowed & AGENT_DENY_DOCUMENTED, "a route is both allowed and denied"
    unclassified = served_routes(app) - allowed - AGENT_DENY_DOCUMENTED
    assert not unclassified, f"classify these routes in app.core.security: {sorted(unclassified)}"


def test_the_lists_name_only_real_routes(app):
    stale = (set(AGENT_ALLOW) | AGENT_DENY_DOCUMENTED) - served_routes(app)
    assert not stale, f"no such routes: {sorted(stale)}"


# -- the matrix -------------------------------------------------------------------------------


@pytest.mark.parametrize(("method", "path"), AGENT_ALLOW, ids=[f"{m} {p}" for m, p in AGENT_ALLOW])
def test_allowed_routes_get_past_the_guard(client, agent, method, path):
    assert call(client, method, path, agent).status_code not in {401, 403}


DENIED = sorted(AGENT_DENY_DOCUMENTED)


@pytest.mark.parametrize(("method", "path"), DENIED, ids=[f"{m} {p}" for m, p in DENIED])
def test_everything_else_is_refused(client, agent, method, path):
    assert call(client, method, path, agent).status_code == 403


# -- permitted and prohibited operations, end to end --------------------------------------------


def test_agent_queues_prepares_and_stages_but_cannot_remove_or_record(client, agent, home):
    item = client.post("/api/queue", json={"posting": JOB["posting"], "company": "Example", "role": "Analyst"}, headers=agent)
    assert item.status_code == 201, item.text
    item_id = item.json()["id"]
    assert client.get(f"/api/queue/{item_id}", headers=agent).status_code == 200
    assert client.put(f"/api/queue/{item_id}", json={"role": "Data Analyst"}, headers=agent).status_code == 200
    assert client.post(f"/api/queue/{item_id}/prepare", json={}, headers=agent).status_code not in {401, 403}

    assert client.post(f"/api/queue/{item_id}/remove", json={}, headers=agent).status_code == 403
    assert client.get(f"/api/queue/{item_id}", headers=UI).status_code == 200  # still there

    assert client.post("/api/applications", json=JOB, headers=agent).status_code == 403
    assert client.get("/api/applications", headers=agent).json() == {"applications": []}


def test_agent_stages_but_cannot_review_confirm_or_finalize(client, agent):
    staged = client.post("/api/application-attempts", json=JOB, headers=agent)
    assert staged.status_code == 201, staged.text
    attempt = staged.json()
    root = f"/api/application-attempts/{attempt['id']}"
    assert client.get(root, headers=agent).status_code == 200
    assert client.get(f"{root}/generations/1/resume.pdf", headers=agent).status_code == 403
    binding = {"generation": 1, "manifest_sha256": attempt["manifest_sha256"]}
    for action, body in (
        ("approve", {**binding, "decision": "approve_for_manual_submission"}),
        ("confirm", {**binding, "decision": "submitted"}),
        ("resolve", {**binding, "decision": "cancelled"}),
        ("finalize", {}),
    ):
        assert client.post(f"{root}/{action}", json=body, headers=agent).status_code == 403
    assert client.get(root, headers=agent).json()["state"] == "staged"


def test_ui_and_extension_keep_working_with_an_agent_paired(client, agent):
    assert client.post("/api/queue", json={"posting": "Role at Acme"}, headers=UI).status_code == 201
    token = client.post("/api/extension/pair", json={}, headers=UI).json()["token"]
    ext = {"Authorization": f"Bearer {token}", "Origin": "chrome-extension://abcdefghijklmnop"}
    assert client.get("/api/ext/hello", headers=ext).status_code == 200


# -- how the token is presented ----------------------------------------------------------------


def test_agent_token_with_the_ui_header_is_refused(client, agent):
    assert client.get("/api/queue", headers={**agent, **UI}).status_code == 403
    assert client.post("/api/queue", json={"posting": "x"}, headers={**agent, **UI}).status_code == 403


@pytest.mark.parametrize("origin", [BASE, "http://localhost:8417", "https://evil.example", "chrome-extension://abc"])
def test_agent_token_from_a_browser_is_refused(client, agent, origin):
    assert client.get("/api/queue", headers={**agent, "Origin": origin}).status_code == 403


def test_agent_token_is_not_an_extension_token(client, agent):
    client.post("/api/extension/pair", json={}, headers=UI)
    assert client.get("/api/ext/answers", headers=agent).status_code == 403
    assert client.get("/api/ext/hello", headers={**agent, "Origin": "chrome-extension://abc"}).status_code == 403


def test_wrong_old_or_missing_tokens_are_401(client, agent):
    assert client.get("/api/queue", headers={"Authorization": "Bearer tla_wrong"}).status_code == 401
    client.post("/api/agent/pair", json={}, headers=UI)  # a new token replaces the old one
    assert client.get("/api/queue", headers=agent).status_code == 401
    client.post("/api/agent/unpair", json={}, headers=UI)
    assert client.get("/api/agent", headers=UI).json() == {"paired": False, "paired_at": None}


def test_agent_writes_still_need_json(client, agent):
    response = client.post("/api/queue", content=b"posting=x", headers={**agent, "Content-Type": "application/x-www-form-urlencoded"})
    assert response.status_code == 415


def test_head_follows_get(client, agent):
    assert client.head("/api/queue", headers=agent).status_code not in {401, 403}
    assert client.head("/api/preferences", headers=agent).status_code == 403


def test_agent_file_keeps_only_a_digest(client, agent, home):
    data = json.loads((home / "agent.json").read_text(encoding="utf-8"))
    assert set(data) == {"token_sha256", "paired_at"}
    assert "tla_" not in (home / "agent.json").read_text(encoding="utf-8")
    assert not (home / "extension.json").exists()


def test_principal_names_the_caller():
    assert principal({"authorization": "Bearer tla_x"}, "/api/queue") == "agent"
    assert principal({"authorization": "Bearer tlr_x"}, "/api/ext/hello") == "extension"
    assert principal({"x-tailor-client": "ui"}, "/api/queue") == "ui"


# -- defense in depth: the routes refuse the agent themselves ------------------------------------


def agent_request(app) -> Request:
    return Request({
        "type": "http", "app": app, "method": "POST", "path": "/", "query_string": b"",
        "headers": [(b"origin", BASE.encode())], "state": {"principal": "agent"},
    })


def test_review_routes_refuse_the_agent_even_past_the_guard(app):
    request = agent_request(app)
    attempt_id = SAMPLES["attempt_id"]
    binding = {"generation": 1, "manifest_sha256": "0" * 64}
    calls = [
        lambda: export_router.approve_application(
            attempt_id, export_router.Approval(**binding, decision="approve_for_manual_submission"), request),
        lambda: export_router.confirm_application(
            attempt_id, export_router.Confirmation(**binding, decision="submitted"), request),
        lambda: export_router.resolve_application(
            attempt_id, export_router.Resolution(**binding, decision="cancelled"), request),
        lambda: export_router.finalize_application(attempt_id, export_router.EmptyBody(), request),
        lambda: export_router.purge_application(attempt_id, export_router.EmptyBody(), request),
        lambda: export_router.create_application(export_router.CreateApplicationBody(**JOB), request),
    ]
    for route in calls:
        with pytest.raises(HTTPException) as refused:
            route()
        assert refused.value.status_code == 403


def test_agent_history_read_does_not_reject_old_application(client, agent):
    from app.preferences.store import Preferences, PreferencesStore

    assert client.post("/api/applications", json={**JOB, "date": "2020-01-01"}, headers=UI).status_code == 201
    PreferencesStore(client.app.state.settings.home).save(Preferences(auto_reject_days=1))
    rows = client.get("/api/applications", headers=agent).json()["applications"]
    assert rows[0]["status"] == "applied"
    assert "pdf_filename" not in rows[0]
    assert client.get("/api/applications", headers=UI).json()["applications"][0]["status"] == "rejected"


def test_agent_reads_do_not_create_the_database(client, agent, home):
    assert client.get("/api/application-attempts/a_" + "0" * 32, headers=agent).status_code == 404
    assert not (home / "tailor.db").exists()


def test_agent_queue_read_does_not_migrate_existing_database(client, agent, home):
    import sqlite3
    from contextlib import closing

    with closing(sqlite3.connect(home / "tailor.db")) as conn:
        conn.execute("PRAGMA user_version = 8")
    assert client.get("/api/queue", headers=agent).status_code == 503
    with closing(sqlite3.connect(home / "tailor.db")) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 8


def test_extension_token_cannot_be_combined_with_ui_header(client):
    token = client.post("/api/extension/pair", json={}, headers=UI).json()["token"]
    refused = client.post("/api/application-attempts", json=JOB,
                          headers={**UI, "Authorization": f"Bearer {token}"})
    assert refused.status_code == 403


def test_agent_queue_responses_expose_counts_only(client, agent, app):
    made = client.post("/api/queue", json={"posting": "Job description"}, headers=agent)
    assert made.status_code == 201
    item_id = made.json()["id"]
    app.state.queue.set_prep(item_id, "ready", {
        "answers": [{"question": "private question", "text": "private synthetic answer"}],
        "notes": ["private error"], "error": "private error",
    })
    path = f"/api/queue/{item_id}"
    for result in [
        client.get(path, headers=agent).json(),
        client.get("/api/queue", headers=agent).json()["items"][0],
        client.put(path, json={"role": "Analyst"}, headers=agent).json(),
    ]:
        assert "posting" not in result and "prep" not in result
        assert result["prep_summary"]["answers"] == 1
        assert "private" not in json.dumps(result)
    assert client.get(path, headers=UI).json()["prep"]["answers"][0]["text"] == "private synthetic answer"


def test_release_defaults_disable_agent_even_with_a_stored_token(home):
    from app.agent.router import agent_pairing

    token = agent_pairing(home).pair()
    app = create_app(Settings(home=home, port=PORT), compiler=None, rewriter=None, local=None)
    client = TestClient(app, base_url=BASE)
    assert client.get("/api/queue", headers={"Authorization": f"Bearer {token}"}).status_code in {401, 403}
    assert client.get("/api/agent", headers=UI).json()["enabled"] is False
    assert client.post("/api/agent/pair", headers=UI, json={}).status_code == 403
