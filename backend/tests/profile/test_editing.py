import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
BULLET = "b.acme-analytics.1"
GOOD = "Cached PostgreSQL queries behind a FastAPI service on AWS, cutting report time by 35%."


@pytest.fixture
def client(home, sample_tex: str) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, port=PORT), compiler=None)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


def version(client: TestClient) -> str:
    return client.get("/api/profile").json()["profile_version"]


def test_bullets_list_includes_variants_and_version(client: TestClient) -> None:
    body = client.get("/api/profile/bullets").json()
    assert body["profile_version"] == version(client)
    bullet = body["entries"][0]["bullets"][0]
    assert bullet["variants"] == [
        {"id": "v1", "text": bullet["text"], "approved": True, "approved_by": "import", "violations": []}
    ]


def test_get_bullet(client: TestClient) -> None:
    body = client.get(f"/api/profile/bullets/{BULLET}").json()
    assert body["bullet"]["id"] == BULLET
    assert client.get("/api/profile/bullets/b.missing").status_code == 404
    assert client.get("/api/profile/bullets/Bad%20Id").status_code == 422


def test_check_is_a_dry_run(client: TestClient, home) -> None:
    before = (home / "profile" / "resume.yml").read_bytes()
    ok = client.post(f"/api/profile/bullets/{BULLET}/variants/check", json={"text": GOOD}, headers=UI).json()
    assert ok == {"ok": True, "text": GOOD, "error": None, "violations": []}
    bad = client.post(
        f"/api/profile/bullets/{BULLET}/variants/check", json={"text": "Used Redis to cut time by 90%."}, headers=UI
    ).json()
    assert not bad["ok"] and {v["kind"] for v in bad["violations"]} == {"metric", "tech"}
    broken = client.post(f"/api/profile/bullets/{BULLET}/variants/check", json={"text": "**x"}, headers=UI).json()
    assert not broken["ok"] and "formatting" in broken["error"]
    assert (home / "profile" / "resume.yml").read_bytes() == before


def test_add_then_remove_variant(client: TestClient) -> None:
    created = client.post(
        f"/api/profile/bullets/{BULLET}/variants", json={"text": GOOD, "profile_version": version(client)}, headers=UI
    )
    assert created.status_code == 201
    body = created.json()
    assert body["variant_id"] == "v2"
    assert [v["id"] for v in body["bullet"]["variants"]] == ["v1", "v2"]
    assert body["bullet"]["variants"][1]["approved_by"] == "user"
    assert body["profile_version"] == version(client)

    removed = client.post(
        f"/api/profile/bullets/{BULLET}/variants/v2/remove", json={"profile_version": body["profile_version"]}, headers=UI
    )
    assert removed.status_code == 200
    assert [v["id"] for v in removed.json()["bullet"]["variants"]] == ["v1"]


def test_stale_version_is_conflict(client: TestClient) -> None:
    stale = version(client)
    client.post(f"/api/profile/bullets/{BULLET}/variants", json={"text": GOOD, "profile_version": stale}, headers=UI)
    again = client.post(
        f"/api/profile/bullets/{BULLET}/variants",
        json={"text": "Cut report time by 35%.", "profile_version": stale},
        headers=UI,
    )
    assert again.status_code == 409


def test_unsupported_wording_is_refused_with_violations(client: TestClient) -> None:
    response = client.post(
        f"/api/profile/bullets/{BULLET}/variants",
        json={"text": "Led the Kubernetes rollout.", "profile_version": version(client)},
        headers=UI,
    )
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert {v["kind"] for v in detail["violations"]} == {"scope", "tech"}


@pytest.mark.parametrize(
    ("path", "payload", "code"),
    [
        (f"/api/profile/bullets/{BULLET}/variants/v1/remove", {}, 422),
        (f"/api/profile/bullets/{BULLET}/variants/v9/remove", None, 404),
        ("/api/profile/bullets/b.none/retire", {"retired": True}, 404),
        (f"/api/profile/bullets/{BULLET}/variants", {"text": "Cut time by 35%.", "profile_version": "zz"}, 422),
    ],
)
def test_errors(client: TestClient, path: str, payload: dict | None, code: int) -> None:
    body = {"profile_version": version(client), **(payload or {})}
    assert client.post(path, json=body, headers=UI).status_code == code


def test_retire_toggles_and_hides_bullet_from_render(client: TestClient) -> None:
    response = client.post(
        f"/api/profile/bullets/{BULLET}/retire", json={"retired": True, "profile_version": version(client)}, headers=UI
    )
    assert response.json()["bullet"]["retired"] is True
    assert "caching PostgreSQL" not in client.get("/api/profile/rendered.tex").text


def test_edits_without_profile_are_404(home) -> None:
    client = TestClient(create_app(Settings(home=home, port=PORT), compiler=None), base_url=f"http://127.0.0.1:{PORT}")
    response = client.post(
        f"/api/profile/bullets/{BULLET}/retire", json={"retired": True, "profile_version": "0" * 16}, headers=UI
    )
    assert response.status_code == 404


def test_set_and_clear_default_wording(client: TestClient) -> None:
    created = client.post(
        f"/api/profile/bullets/{BULLET}/variants", json={"text": GOOD, "profile_version": version(client)}, headers=UI
    ).json()
    assert created["bullet"]["preferred"] is None
    pinned = client.post(
        f"/api/profile/bullets/{BULLET}/preferred",
        json={"variant_id": "v2", "profile_version": created["profile_version"]},
        headers=UI,
    )
    assert pinned.status_code == 200
    assert pinned.json()["bullet"]["preferred"] == "v2"
    cleared = client.post(
        f"/api/profile/bullets/{BULLET}/preferred",
        json={"variant_id": None, "profile_version": pinned.json()["profile_version"]},
        headers=UI,
    )
    assert cleared.json()["bullet"]["preferred"] is None


def test_default_wording_must_exist(client: TestClient) -> None:
    response = client.post(
        f"/api/profile/bullets/{BULLET}/preferred", json={"variant_id": "v9", "profile_version": version(client)}, headers=UI
    )
    assert response.status_code == 404
