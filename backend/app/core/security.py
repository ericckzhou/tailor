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

An agent such as Hermes calls the API with its own token, ``Authorization: Bearer tla_...``,
and only on the routes in ``AGENT_ALLOW``; everything else answers 403. It is refused
outright when it also sends the UI's header or any Origin (ambiguous or browser-borne), and
under ``/api/ext/``. This keeps a mistaken agent step from approving, confirming or deleting
anything. It is **not** a security boundary against a hostile program running as the same
user, which can send the UI's header itself or read the token files.

Each request that passes is tagged ``scope["state"]["principal"]``: ``ui``, ``extension``
or ``agent``, so routes can refuse the agent themselves too.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass

__all__ = [
    "AGENT_ALLOW", "AGENT_DENY_DOCUMENTED", "AGENT_TOKEN_PREFIX", "CLIENT_HEADER", "EXTENSION_PREFIX",
    "GuardMiddleware", "GuardPolicy", "Rejection", "check_request", "principal",
]

CLIENT_HEADER = "X-Tailor-Client"
CLIENT_VALUE = "ui"
MAX_BODY_BYTES = 1_000_000
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
VITE_PORT = 5417
EXTENSION_PREFIX = "/api/ext/"
_EXTENSION_ORIGINS = ("chrome-extension://", "moz-extension://")
AGENT_TOKEN_PREFIX = "tla_"
EXTENSION_TOKEN_PREFIX = "tlr_"

# What the agent may call, as (method, route path); see the plan's "Who may call what".
# GET also covers HEAD. Everything not listed is refused.
AGENT_ALLOW: tuple[tuple[str, str], ...] = (
    ("GET", "/api/rewrite/status"),
    ("GET", "/api/extension"),
    ("GET", "/api/queue"),
    ("POST", "/api/queue"),
    ("GET", "/api/queue/{item_id}"),
    ("PUT", "/api/queue/{item_id}"),
    ("POST", "/api/queue/{item_id}/prepare"),
    ("POST", "/api/queue/{item_id}/outcome"),  # blocked/failed only; never applied
    ("GET", "/api/applications"),
    ("GET", "/api/applications/earlier"),
    ("POST", "/api/application-attempts"),
    ("POST", "/api/application-attempts/{attempt_id}/restage"),
    ("GET", "/api/application-attempts"),
    ("GET", "/api/application-attempts/{attempt_id}"),
)

# Every other route, refused to the agent on purpose. A test fails when a route is in neither
# list, so a new endpoint has to be classified before it ships.
AGENT_DENY_DOCUMENTED: frozenset[tuple[str, str]] = frozenset({
    ("GET", "/api/health"),
    # Raw profile, answer bank and document contents are kept out of the agent's staging interface.
    ("GET", "/api/profile"), ("GET", "/api/answers"),
    ("POST", "/api/tailor/preview"), ("POST", "/api/tailor/pdf"),
    ("GET", "/api/application-attempts/{attempt_id}/generations/{number}/{kind}.pdf"),
    # profile: import and editing are yours
    ("POST", "/api/profile/import/preview"), ("POST", "/api/profile/import"), ("GET", "/api/profile/rendered.tex"),
    ("GET", "/api/profile/bullets"), ("POST", "/api/profile/import/extract"), ("POST", "/api/profile/import/check"),
    ("POST", "/api/profile/import/approve"), ("GET", "/api/profile/bullets/{bullet_id}"),
    ("POST", "/api/profile/bullets/{bullet_id}/variants/check"), ("POST", "/api/profile/bullets/{bullet_id}/variants"),
    ("POST", "/api/profile/bullets/{bullet_id}/variants/{variant_id}/remove"),
    ("POST", "/api/profile/bullets/{bullet_id}/preferred"), ("POST", "/api/profile/bullets/{bullet_id}/retire"),
    ("POST", "/api/profile/entries/experience"), ("POST", "/api/profile/entries/projects"),
    ("POST", "/api/profile/entries/{entry_id}/bullets"), ("POST", "/api/profile/entries/{entry_id}/remove"),
    ("POST", "/api/profile/entries/education"), ("PUT", "/api/profile/entries/education/{entry_id}"),
    ("POST", "/api/profile/sections/custom"), ("PUT", "/api/profile/sections/custom/{section_id}"),
    ("POST", "/api/profile/sections/custom/{section_id}/remove"), ("PUT", "/api/profile/sections/order"),
    ("POST", "/api/profile/bullets/{bullet_id}/remove"), ("PUT", "/api/profile/skills"),
    ("PUT", "/api/profile/entries/experience/{entry_id}"), ("PUT", "/api/profile/entries/projects/{entry_id}"),
    ("PUT", "/api/profile/bullets/{bullet_id}/text"), ("GET", "/api/profile/resume.pdf"),
    # submissions: recording, review and attestation are yours
    ("POST", "/api/applications"),
    ("POST", "/api/application-attempts/{attempt_id}/approve"), ("POST", "/api/application-attempts/{attempt_id}/confirm"),
    ("POST", "/api/application-attempts/{attempt_id}/resolve"), ("POST", "/api/application-attempts/{attempt_id}/finalize"),
    ("POST", "/api/application-attempts/{attempt_id}/purge"),  # deleting documents is yours
    # recorded applications: status, milestones, links, removal (decision D3: not the agent's for now)
    ("PUT", "/api/applications/{application_id}/status"), ("POST", "/api/applications/{application_id}/remove"),
    ("POST", "/api/applications/{application_id}/restore"), ("GET", "/api/applications/{application_id}/resume.pdf"),
    ("GET", "/api/applications/{application_id}/cover-letter.pdf"),
    ("PUT", "/api/applications/{application_id}/tracking-url"), ("GET", "/api/applications/{application_id}/events"),
    ("POST", "/api/applications/{application_id}/events"),
    ("PUT", "/api/applications/{application_id}/events/{event_id}"),
    ("POST", "/api/applications/{application_id}/events/{event_id}/remove"), ("GET", "/api/events"),
    # tools the agent does without: fetching pages, AI settings and drafting, preferences
    ("POST", "/api/tailor/fetch-posting"), ("PUT", "/api/rewrite/provider"), ("PUT", "/api/rewrite/model"),
    ("POST", "/api/rewrite/suggest"), ("POST", "/api/rewrite/gaps"), ("POST", "/api/letter/draft"),
    ("POST", "/api/letter/check"), ("POST", "/api/letter/pdf"), ("GET", "/api/preferences"), ("PUT", "/api/preferences"),
    ("PUT", "/api/answers"),
    # queue removal is yours
    ("POST", "/api/queue/{item_id}/remove"),
    ("GET", "/api/suggestions"), ("POST", "/api/suggestions/{suggestion_id}/accept"),
    ("POST", "/api/suggestions/{suggestion_id}/dismiss"),
    # tokens are minted and revoked only in the app
    ("POST", "/api/extension/pair"), ("POST", "/api/extension/unpair"),
    ("GET", "/api/agent"), ("POST", "/api/agent/pair"), ("POST", "/api/agent/unpair"),
    ("GET", "/api/captures/{capture_id}"),
    # the extension's own routes never take the agent token
    ("GET", "/api/ext/hello"), ("GET", "/api/ext/answers"), ("POST", "/api/ext/postings"), ("POST", "/api/ext/queue"),
    ("GET", "/api/ext/applications"), ("GET", "/api/ext/applications/{application_id}"),
    ("GET", "/api/ext/applications/{application_id}/resume.pdf"),
    ("GET", "/api/ext/applications/{application_id}/cover-letter.pdf"), ("GET", "/api/ext/attempts"),
    ("GET", "/api/ext/attempts/match"), ("GET", "/api/ext/attempts/{attempt_id}/generations/{number}/{kind}.pdf"),
    ("POST", "/api/ext/attempts/{attempt_id}/approve"),
    ("POST", "/api/ext/attempts/{attempt_id}/confirm"),  # only after your click in the extension
    ("GET", "/api/ext/history"), ("POST", "/api/ext/match-fields"), ("POST", "/api/ext/draft-answers"),
    ("POST", "/api/ext/check-answer"), ("POST", "/api/ext/answers/custom/remove"), ("POST", "/api/ext/answers/custom"),
})


def _route_pattern(path: str) -> re.Pattern[str]:
    # A {parameter} matches one path segment, as in the router; the route itself validates it further.
    return re.compile("".join("[^/]+" if part.startswith("{") else re.escape(part)
                              for part in re.split(r"(\{[^}]+\})", path)))


_AGENT_ROUTES = tuple((method, _route_pattern(path)) for method, path in AGENT_ALLOW)


def _agent_may(method: str, path: str) -> bool:
    method = "GET" if method.upper() == "HEAD" else method.upper()
    return any(method == allowed and pattern.fullmatch(path) for allowed, pattern in _AGENT_ROUTES)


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
    # Says whether a bearer token is the paired agent's; None: no agent is let in.
    agent_token: Callable[[str], bool] | None = None

    @classmethod
    def for_port(
        cls, port: int, *, dev: bool, extension_token: Callable[[str], bool] | None = None,
        agent_token: Callable[[str], bool] | None = None,
    ) -> "GuardPolicy":
        hosts = frozenset({f"127.0.0.1:{port}", f"localhost:{port}"})
        origins = {f"http://{host}" for host in hosts}
        if dev:
            origins |= {f"http://127.0.0.1:{VITE_PORT}", f"http://localhost:{VITE_PORT}"}
        return cls(hosts=hosts, origins=frozenset(origins), extension_token=extension_token, agent_token=agent_token)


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


def _check_agent(policy: GuardPolicy, method: str, headers: Mapping[str, str], path: str) -> Rejection | None:
    if path.startswith(EXTENSION_PREFIX):
        return Rejection(403, "the agent token is not accepted on extension routes")
    if "origin" in headers:
        return Rejection(403, "the agent token is not accepted from a browser (Origin present)")
    if CLIENT_HEADER.lower() in headers:
        return Rejection(403, f"send either the agent token or {CLIENT_HEADER}, not both")
    problem = _length_problem(policy, headers)
    if problem is not None:
        return problem
    if policy.agent_token is None or not policy.agent_token(_bearer(headers)):
        return Rejection(401, "the agent is not paired; connect it on the Settings tab")
    if not _agent_may(method, path):
        return Rejection(403, "the agent may not call this endpoint")
    if method.upper() not in SAFE_METHODS and not _is_json(headers.get("content-type", "")):
        return Rejection(415, "request body must be application/json")
    return None


def principal(headers: Mapping[str, str], path: str) -> str:
    """Who a request that passed ``check_request`` comes from: ``extension``, ``agent`` or ``ui``."""
    if path.startswith(EXTENSION_PREFIX):
        return "extension"
    return "agent" if _bearer(headers).startswith(AGENT_TOKEN_PREFIX) else "ui"


def check_request(
    policy: GuardPolicy, method: str, headers: Mapping[str, str], path: str = ""
) -> Rejection | None:
    """``headers`` keys must be lower-case. Returns None when the request may proceed."""
    if headers.get("host", "") not in policy.hosts:
        return Rejection(400, "unexpected Host header")
    token = _bearer(headers)
    if token.startswith(AGENT_TOKEN_PREFIX):
        return _check_agent(policy, method, headers, path)
    if path.startswith(EXTENSION_PREFIX):
        return _check_extension(policy, method, headers)
    if token.startswith(EXTENSION_TOKEN_PREFIX):
        return Rejection(403, "the extension token is accepted only on extension routes")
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
        path = scope.get("path", "")
        rejection = check_request(self.policy, scope["method"], headers, path)
        if rejection is not None:
            await _reject(send, rejection)
            return
        scope.setdefault("state", {})["principal"] = principal(headers, path)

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
