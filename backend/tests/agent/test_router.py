"""Connecting the agent: only the app's own UI can mint, show or revoke its token."""

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from starlette.requests import Request

from app.agent import router as agent_router
from app.core.config import Settings
from app.main import create_app

UI = {"X-Tailor-Client": "ui"}


@pytest.fixture
def app(home):
    return create_app(Settings(home=home, agent_enabled=True, port=8417), compiler=None, rewriter=None)


@pytest.fixture
def client(app) -> TestClient:
    return TestClient(app, base_url="http://127.0.0.1:8417")


def test_pair_shows_the_token_once_and_unpair_revokes_it(client):
    assert client.get("/api/agent").json() == {"paired": False, "paired_at": None}
    paired = client.post("/api/agent/pair", json={}, headers=UI).json()
    assert paired["paired"] and paired["paired_at"] and paired["token"].startswith("tla_")
    status = client.get("/api/agent").json()
    assert status["paired"] and "token" not in status
    assert client.post("/api/agent/unpair", json={}, headers=UI).json()["paired"] is False


def test_pairing_needs_the_ui(client):
    assert client.post("/api/agent/pair", json={}).status_code == 403
    token = client.post("/api/agent/pair", json={}, headers=UI).json()["token"]
    agent = {"Authorization": f"Bearer {token}"}
    assert client.post("/api/agent/pair", json={}, headers=agent).status_code == 403
    assert client.post("/api/agent/unpair", json={}, headers=agent).status_code == 403
    assert client.get("/api/agent", headers=agent).status_code == 403


def test_agent_and_extension_tokens_are_separate(client):
    agent = client.post("/api/agent/pair", json={}, headers=UI).json()["token"]
    extension = client.post("/api/extension/pair", json={}, headers=UI).json()["token"]
    assert client.get("/api/queue", headers={"Authorization": f"Bearer {agent}"}).status_code == 200
    assert client.get("/api/ext/hello", headers={"Authorization": f"Bearer {agent}"}).status_code == 403
    assert client.get("/api/ext/hello", headers={"Authorization": f"Bearer {extension}"}).status_code == 200
    # Disconnecting one leaves the other.
    client.post("/api/agent/unpair", json={}, headers=UI)
    assert client.get("/api/ext/hello", headers={"Authorization": f"Bearer {extension}"}).status_code == 200


def test_routes_refuse_anything_but_the_ui_past_the_guard(app):
    for who in ("agent", "extension", None):
        state = {} if who is None else {"principal": who}
        request = Request({"type": "http", "app": app, "method": "POST", "path": "/", "headers": [], "state": state})
        for route in (agent_router.pair_agent, agent_router.unpair_agent, agent_router.agent_status):
            with pytest.raises(HTTPException) as refused:
                route(request)
            assert refused.value.status_code == 403
