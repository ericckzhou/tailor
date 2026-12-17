"""Pair or disconnect the agent from the app's Settings tab. Only the UI can mint or revoke its token."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from app.extension.pairing import PairingStore

__all__ = ["router"]

AGENT_FILE = "agent.json"
AGENT_PREFIX = "tla_"

router = APIRouter(tags=["agent"])


def agent_pairing(home) -> PairingStore:
    return PairingStore(home, file=AGENT_FILE, prefix=AGENT_PREFIX)


def _store(request: Request) -> PairingStore:
    # The guard already refuses the agent here; this is a second, independent check.
    if getattr(request.state, "principal", None) != "ui":
        raise HTTPException(403, "only the Tailor app can connect or disconnect the agent")
    return request.app.state.agent_pairing


@router.get("/api/agent")
def agent_status(request: Request) -> dict:
    return _store(request).status()


@router.post("/api/agent/pair")
def pair_agent(request: Request) -> dict:
    """A new agent token, shown once; any earlier one stops working."""
    store = _store(request)
    token = store.pair()
    return {**store.status(), "token": token}


@router.post("/api/agent/unpair")
def unpair_agent(request: Request) -> dict:
    store = _store(request)
    store.unpair()
    return store.status()
