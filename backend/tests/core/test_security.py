import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.core.security import GuardPolicy, check_request
from app.core.config import Settings

PORT = 8417
UI = {"X-Tailor-Client": "ui"}


@pytest.fixture
def policy() -> GuardPolicy:
    return GuardPolicy.for_port(PORT, dev=False)


def _check(policy: GuardPolicy, method: str = "GET", **headers: str):
    return check_request(policy, method, {k.lower().replace("_", "-"): v for k, v in headers.items()})


def test_valid_get_passes(policy: GuardPolicy) -> None:
    assert _check(policy, host=f"127.0.0.1:{PORT}") is None
    assert _check(policy, host=f"localhost:{PORT}") is None


@pytest.mark.parametrize("host", ["evil.example", f"127.0.0.1:{PORT + 1}", "", f"attacker.localhost:{PORT}"])
def test_unexpected_host_is_rejected(policy: GuardPolicy, host: str) -> None:
    assert _check(policy, host=host).status == 400


def test_foreign_origin_is_rejected_even_for_get(policy: GuardPolicy) -> None:
    rejection = _check(policy, host=f"127.0.0.1:{PORT}", origin="https://evil.example")
    assert rejection.status == 403


def test_state_change_requires_custom_header(policy: GuardPolicy) -> None:
    rejection = _check(policy, "POST", host=f"127.0.0.1:{PORT}", content_type="application/json")
    assert rejection.status == 403
    assert "X-Tailor-Client" in rejection.reason


def test_state_change_with_wrong_header_value_is_rejected(policy: GuardPolicy) -> None:
    rejection = _check(
        policy, "POST", host=f"127.0.0.1:{PORT}", content_type="application/json", x_tailor_client="extension"
    )
    assert rejection.status == 403


@pytest.mark.parametrize("ctype", ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", ""])
def test_state_change_requires_json(policy: GuardPolicy, ctype: str) -> None:
    rejection = _check(policy, "POST", host=f"127.0.0.1:{PORT}", content_type=ctype, x_tailor_client="ui")
    assert rejection.status == 415


def test_json_with_charset_is_accepted(policy: GuardPolicy) -> None:
    assert (
        _check(
            policy,
            "POST",
            host=f"127.0.0.1:{PORT}",
            content_type="application/json; charset=utf-8",
            x_tailor_client="ui",
            origin=f"http://127.0.0.1:{PORT}",
        )
        is None
    )


def test_oversized_body_is_rejected(policy: GuardPolicy) -> None:
    rejection = _check(
        policy,
        "POST",
        host=f"127.0.0.1:{PORT}",
        content_type="application/json",
        x_tailor_client="ui",
        content_length=str(5_000_000),
    )
    assert rejection.status == 413


def test_dev_policy_allows_vite_origin_only_when_enabled() -> None:
    dev = GuardPolicy.for_port(PORT, dev=True)
    prod = GuardPolicy.for_port(PORT, dev=False)
    headers = {"host": f"127.0.0.1:{PORT}", "origin": "http://localhost:5417"}
    assert check_request(dev, "GET", headers) is None
    assert check_request(prod, "GET", headers).status == 403


@pytest.fixture
def client(home) -> TestClient:
    app = create_app(Settings(home=home, port=PORT), compiler=None)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def test_middleware_blocks_bad_host_end_to_end(home) -> None:
    app = create_app(Settings(home=home, port=PORT), compiler=None)
    bad = TestClient(app, base_url="http://evil.example")
    assert bad.get("/api/health").status_code == 400


def test_middleware_blocks_form_post_end_to_end(client: TestClient) -> None:
    response = client.post("/api/profile/import", data={"tex": "x"}, headers=UI)
    assert response.status_code == 415


def test_middleware_blocks_post_without_header_end_to_end(client: TestClient) -> None:
    assert client.post("/api/profile/import", json={"tex": "x"}).status_code == 403


def test_no_cors_headers_are_emitted(client: TestClient) -> None:
    response = client.get("/api/health", headers={"Origin": f"http://127.0.0.1:{PORT}"})
    assert "access-control-allow-origin" not in response.headers


def test_api_docs_are_not_exposed(client: TestClient) -> None:
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404


def test_extension_routes_do_not_accept_ui_header(client: TestClient) -> None:
    # Extension routes answer only to the paired token, never to the UI's header.
    assert client.get("/api/ext/answers").status_code == 401
    assert client.get("/api/ext/answers", headers=UI).status_code == 401
