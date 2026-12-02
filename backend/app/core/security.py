"""Request guard for a server that only ever talks to the local UI.

The API binds to loopback, but any web page the user visits can still send
requests to 127.0.0.1. This guard blocks that:

* **Host** must be exactly ``127.0.0.1:<port>`` or ``localhost:<port>``
  (defeats DNS rebinding).
* A present **Origin** must be the app itself (or the Vite dev server when
  dev mode is on). No CORS headers are ever sent.
* **State-changing** requests must carry ``X-Tailor-Client: ui`` and a JSON
  body. Neither can be sent cross-origin without a CORS preflight, which
  this server never approves.
* Bodies are capped in size, both by ``Content-Length`` and while streaming.

The browser extension is not a page of the app, so ``/api/ext/...`` has its own
rule: every request, reads included, must carry ``Authorization: Bearer <token>``
with the token the user paired on the Settings tab, and a present Origin must be
an extension's. A web page can't send that header cross-origin without a
preflight, and can't read the token. Nothing under ``/api/ext/`` answers to the
UI's header alone, and nothing else answers to the token.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping
from dataclasses import dataclass

__all__ = ["CLIENT_HEADER", "EXTENSION_PREFIX", "GuardMiddleware", "GuardPolicy", "Rejection", "check_request"]

CLIENT_HEADER = "X-Tailor-Client"
CLIENT_VALUE = "ui"
MAX_BODY_BYTES = 1_000_000
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
VITE_PORT = 5417
EXTENSION_PREFIX = "/api/ext/"
_EXTENSION_ORIGINS = ("chrome-extension://", "moz-extension://")


@dataclass(frozen=True)
class Rejection:
    status: int
    reason: str


@dataclass(frozen=True)
class GuardPolicy:
    hosts: frozenset[str]
    origins: frozenset[str]
    max_body: int = MAX_BODY_BYTES
    # Says whether a bearer token is the paired extension's; None: no extension is let in.
    extension_token: Callable[[str], bool] | None = None

    @classmethod
    def for_port(
        cls, port: int, *, dev: bool, extension_token: Callable[[str], bool] | None = None
    ) -> "GuardPolicy":
        hosts = frozenset({f"127.0.0.1:{port}", f"localhost:{port}"})
        origins = {f"http://{host}" for host in hosts}
        if dev:
            origins |= {f"http://127.0.0.1:{VITE_PORT}", f"http://localhost:{VITE_PORT}"}
        return cls(hosts=hosts, origins=frozenset(origins), extension_token=extension_token)


def _is_json(content_type: str) -> bool:
    media_type = content_type.split(";", 1)[0].strip().lower()
    return media_type == "application/json"


def _length_problem(policy: GuardPolicy, headers: Mapping[str, str]) -> Rejection | None:
    length_text = headers.get("content-length")
    if length_text is not None:
        if not length_text.isdigit():
            return Rejection(400, "invalid Content-Length")
        if int(length_text) > policy.max_body:
            return Rejection(413, f"request body exceeds {policy.max_body} bytes")
    return None


def _bearer(headers: Mapping[str, str]) -> str:
    scheme, _, token = headers.get("authorization", "").partition(" ")
    return token.strip() if scheme.lower() == "bearer" else ""


def _check_extension(policy: GuardPolicy, method: str, headers: Mapping[str, str]) -> Rejection | None:
    origin = headers.get("origin")
    if origin is not None and not origin.startswith(_EXTENSION_ORIGINS):
        return Rejection(403, "cross-origin requests are not allowed")
    problem = _length_problem(policy, headers)
    if problem is not None:
        return problem
    token = _bearer(headers)
    if policy.extension_token is None or not token or not policy.extension_token(token):
        return Rejection(401, "the extension is not paired; connect it on the Settings tab")
    if method.upper() not in SAFE_METHODS and not _is_json(headers.get("content-type", "")):
        return Rejection(415, "request body must be application/json")
    return None


def check_request(
    policy: GuardPolicy, method: str, headers: Mapping[str, str], path: str = ""
) -> Rejection | None:
    """``headers`` keys must be lower-case. Returns None when the request may proceed."""
    if headers.get("host", "") not in policy.hosts:
        return Rejection(400, "unexpected Host header")
    if path.startswith(EXTENSION_PREFIX):
        return _check_extension(policy, method, headers)
    origin = headers.get("origin")
    if origin is not None and origin not in policy.origins:
        return Rejection(403, "cross-origin requests are not allowed")
    if headers.get("sec-fetch-site") == "cross-site":
        return Rejection(403, "cross-site requests are not allowed")

    problem = _length_problem(policy, headers)
    if problem is not None:
        return problem

    if method.upper() in SAFE_METHODS:
        return None
    if headers.get(CLIENT_HEADER.lower()) != CLIENT_VALUE:
        return Rejection(403, f"missing or invalid {CLIENT_HEADER} header")
    if not _is_json(headers.get("content-type", "")):
        return Rejection(415, "request body must be application/json")
    return None


class GuardMiddleware:
    """Pure ASGI middleware applying ``check_request`` to every HTTP request."""

    def __init__(self, app, policy: GuardPolicy) -> None:
        self.app = app
        self.policy = policy

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers: dict[str, str] = {}
        for raw_key, raw_value in scope["headers"]:
            key = raw_key.decode("latin-1").lower()
            if key in headers and key in {"host", "origin", "content-length", "content-type", "authorization"}:
                await _reject(send, Rejection(400, f"duplicate {key} header"))
                return
            headers[key] = raw_value.decode("latin-1")
        rejection = check_request(self.policy, scope["method"], headers, scope.get("path", ""))
        if rejection is not None:
            await _reject(send, rejection)
            return

        # Bodies without Content-Length (chunked) are counted as they stream in.
        # On overflow we answer 413 ourselves, tell the app the client went
        # away, and drop whatever the app tries to send afterwards.
        received = 0
        started = False
        rejected = False

        async def limited_receive():
            nonlocal received, rejected
            if rejected:
                return {"type": "http.disconnect"}
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.policy.max_body:
                    rejected = True
                    if not started:
                        await _reject(send, Rejection(413, f"request body exceeds {self.policy.max_body} bytes"))
                    return {"type": "http.disconnect"}
            return message

        async def guarded_send(message):
            nonlocal started
            if rejected:
                return
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        await self.app(scope, limited_receive, guarded_send)


async def _reject(send, rejection: Rejection) -> None:
    body = json.dumps({"detail": rejection.reason}).encode("utf-8")
    await send(
        {
            "type": "http.response.start",
            "status": rejection.status,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode("ascii")),
                (b"cache-control", b"no-store"),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})
