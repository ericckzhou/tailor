"""The browser extension's API: pairing, the guard's token rule, captures, applications and field matching."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.answers.model import AnswerBank, CustomAnswer
from app.answers.store import AnswerStore
from app.core.config import Settings
from app.core.security import GuardPolicy, check_request
from app.extension.captures import CAPTURE_TTL_SECONDS, Capture, CaptureBox
from app.extension.match import MatchRequest, candidate_keys, match_fields, match_prompt
from app.extension.pairing import PAIRING_FILE, TOKEN_PREFIX, PairingStore
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore
from app.rewrite.provider import RewriterError

PORT = 8417
HOST = f"127.0.0.1:{PORT}"
UI = {"X-Tailor-Client": "ui"}
EXT_ORIGIN = "chrome-extension://abcdefghijklmnop"


class FakeRewriter:
    model = "fake-model"

    def __init__(self, answer: Any) -> None:
        self.answer = answer
        self.calls: list[tuple[str, str, dict]] = []

    def propose(self, request):  # pragma: no cover - not used here
        raise AssertionError

    def structured(self, system: str, user: str, tool: dict) -> Any:
        self.calls.append((system, user, tool))
        return self.answer


@pytest.fixture
def rewriter() -> FakeRewriter:
    return FakeRewriter({"matches": []})


@pytest.fixture
def client(home, sample_tex: str, rewriter: FakeRewriter) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, port=PORT), compiler=lambda tex: b"%PDF-1.5 fake", rewriter=rewriter)
    return TestClient(app, base_url=f"http://{HOST}")


def pair(client: TestClient) -> dict[str, str]:
    token = client.post("/api/extension/pair", json={}, headers=UI).json()["token"]
    return {"Authorization": f"Bearer {token}", "Origin": EXT_ORIGIN}


# -- pairing -----------------------------------------------------------------------


def test_pairing_keeps_only_a_hash(home) -> None:
    store = PairingStore(home)
    assert store.status() == {"paired": False, "paired_at": None}
    token = store.pair()
    assert token.startswith(TOKEN_PREFIX)
    assert token not in (home / PAIRING_FILE).read_text(encoding="utf-8")
    assert store.verify(token)
    assert not store.verify(token + "x")
    assert not store.verify("")
    assert store.status()["paired"]


def test_a_new_token_replaces_the_old_one_and_unpair_drops_it(home) -> None:
    store = PairingStore(home)
    first = store.pair()
    second = store.pair()
    assert not store.verify(first)
    assert store.verify(second)
    store.unpair()
    assert not store.verify(second)
    assert store.status()["paired"] is False


def test_unreadable_pairing_file_means_unpaired(home) -> None:
    (home / PAIRING_FILE).write_text("[1,2]", encoding="utf-8")
    assert not PairingStore(home).verify("tlr_x")


# -- guard -------------------------------------------------------------------------


def _policy(valid: str = "good") -> GuardPolicy:
    return GuardPolicy.for_port(PORT, dev=False, extension_token=lambda token: token == valid)


def _ext(method: str = "GET", **headers: str):
    base = {"host": HOST, "authorization": "Bearer good"}
    base.update({k.lower().replace("_", "-"): v for k, v in headers.items()})
    return check_request(_policy(), method, base, "/api/ext/answers")


def test_extension_route_needs_the_token() -> None:
    assert _ext() is None
    assert _ext(origin=EXT_ORIGIN) is None
    assert _ext(authorization="Bearer bad").status == 401
    assert _ext(authorization="good").status == 401
    rejection = check_request(_policy(), "GET", {"host": HOST}, "/api/ext/answers")
    assert rejection.status == 401


def test_extension_route_refuses_web_origins_even_with_the_token() -> None:
    assert _ext(origin="https://evil.example").status == 403
    assert _ext(origin=f"http://{HOST}").status == 403


def test_extension_route_needs_json_for_changes_but_not_the_ui_header() -> None:
    assert _ext("POST", content_type="application/json") is None
    assert _ext("POST", content_type="text/plain").status == 415


def test_extension_route_checks_host_and_size() -> None:
    assert _ext(host="evil.example").status == 400
    assert _ext(content_length="99999999").status == 413


def test_ui_header_alone_does_not_open_extension_routes(client: TestClient) -> None:
    response = client.get("/api/ext/answers", headers=UI)
    assert response.status_code == 401


def test_without_pairing_no_token_works() -> None:
    policy = GuardPolicy.for_port(PORT, dev=False)
    rejection = check_request(policy, "GET", {"host": HOST, "authorization": "Bearer x"}, "/api/ext/hello")
    assert rejection.status == 401


def test_token_does_not_open_ui_routes(client: TestClient) -> None:
    headers = pair(client)
    assert client.get("/api/answers", headers=headers).status_code == 403  # extension origin is not the UI's
    no_origin = {"Authorization": headers["Authorization"], "Content-Type": "application/json"}
    assert client.post("/api/extension/pair", headers=no_origin).status_code == 403  # no X-Tailor-Client


def test_unpairing_locks_the_extension_out(client: TestClient) -> None:
    headers = pair(client)
    assert client.get("/api/ext/hello", headers=headers).json()["app"] == "tailor"
    client.post("/api/extension/unpair", json={}, headers=UI)
    assert client.get("/api/ext/hello", headers=headers).status_code == 401


# -- answers, captures and applications ---------------------------------------------


def test_answers_fill_gaps_from_the_resume(client: TestClient, home) -> None:
    AnswerStore(home).save(AnswerBank(answers={"email": "work@example.com", "needs_sponsorship": "No"}))
    body = client.get("/api/ext/answers", headers=pair(client)).json()
    assert body["answers"]["email"] == "work@example.com"  # saved beats the resume
    assert body["answers"]["first_name"] == "Alex"
    assert body["answers"]["needs_sponsorship"] == "No"
    assert any(f["key"] == "veteran" for f in body["fields"])


def test_captured_posting_waits_for_the_tailor_tab(client: TestClient) -> None:
    sent = {"url": "https://jobs.example.com/1", "title": "Backend Developer", "company": "Initech", "text": "We need Go."}
    created = client.post("/api/ext/postings", json=sent, headers=pair(client))
    assert created.status_code == 201
    key = created.json()["id"]
    assert created.json()["path"] == f"/#tailor/capture/{key}"
    assert client.get(f"/api/captures/{key}").json() == sent
    assert client.get("/api/captures/nope").status_code == 404


def test_capture_refuses_a_non_http_link(client: TestClient) -> None:
    response = client.post("/api/ext/postings", json={"url": "javascript:alert(1)", "text": "x"}, headers=pair(client))
    assert response.status_code == 422


def test_capture_box_forgets_old_and_extra_captures() -> None:
    now = [0.0]
    box = CaptureBox(clock=lambda: now[0])
    first = box.add(Capture(None, "", "", "a"))
    now[0] = CAPTURE_TTL_SECONDS + 1
    assert box.get(first) is None
    keys = [box.add(Capture(None, "", "", str(i))) for i in range(25)]
    assert box.get(keys[0]) is None
    assert box.get(keys[-1]).text == "24"


def test_applications_match_the_page_and_serve_pdfs(client: TestClient) -> None:
    made = client.post(
        "/api/applications",
        json={"company": "Initech", "role": "Backend Developer", "date": "2026-12-01", "job_url": "https://boards.greenhouse.io/initech/jobs/1"},
        headers=UI,
    ).json()
    client.post("/api/applications", json={"company": "Other", "role": "PM", "date": "2026-11-01"}, headers=UI)
    headers = pair(client)

    by_link = client.get("/api/ext/applications", params={"url": "https://boards.greenhouse.io/initech/jobs/1?utm_source=x"}, headers=headers).json()
    assert [a["id"] for a in by_link["matches"]] == [made["id"]]
    assert len(by_link["recent"]) == 2
    assert by_link["matches"][0]["pdf_filename"].endswith(".pdf")
    assert by_link["matches"][0]["letter_filename"] is None

    by_name = client.get("/api/ext/applications", params={"company": "Initech Inc.", "role": "Sr. Backend Developer"}, headers=headers).json()
    assert [a["id"] for a in by_name["matches"]] == [made["id"]]

    one = client.get(f"/api/ext/applications/{made['id']}", headers=headers).json()
    assert one["company"] == "Initech" and one["pdf_filename"].endswith(".pdf")
    assert client.get("/api/ext/applications/2026-01-01_nope_nope", headers=headers).status_code == 404

    pdf = client.get(f"/api/ext/applications/{made['id']}/resume.pdf", headers=headers)
    assert pdf.status_code == 200
    assert pdf.content.startswith(b"%PDF")
    assert client.get(f"/api/ext/applications/{made['id']}/cover-letter.pdf", headers=headers).status_code == 404


def test_tracking_link_also_matches(client: TestClient) -> None:
    made = client.post("/api/applications", json={"company": "Initech", "role": "Dev", "date": "2026-12-01"}, headers=UI).json()
    client.put(f"/api/applications/{made['id']}/tracking-url", json={"tracking_url": "https://initech.wd5.myworkdayjobs.com/apply/1"}, headers=UI)
    body = client.get("/api/ext/applications", params={"url": "https://initech.wd5.myworkdayjobs.com/apply/1"}, headers=pair(client)).json()
    assert [a["id"] for a in body["matches"]] == [made["id"]]


# -- field matching --------------------------------------------------------------------


def _request(*fields: dict) -> MatchRequest:
    return MatchRequest.model_validate({"fields": list(fields)})


def test_prompt_shows_labels_and_keys_but_never_answers() -> None:
    bank = AnswerBank(answers={"phone": "555-SECRET"}, custom=(CustomAnswer(question="Why us?", answer="HIDDEN"),))
    request = _request({"id": "f1", "label": "Mobile", "kind": "text"}, {"id": "f2", "label": "Visa?", "kind": "select", "options": ["Yes", "No"]})
    prompt = match_prompt(request, candidate_keys(bank))
    assert "Mobile" in prompt and "Yes | No" in prompt
    assert "custom:0 - Custom question: Why us?" in prompt
    assert "555-SECRET" not in prompt and "HIDDEN" not in prompt


def test_match_keeps_only_known_ids_and_keys() -> None:
    fake = FakeRewriter({"matches": [
        {"id": "f1", "key": "phone"},
        {"id": "f2", "key": "made_up"},
        {"id": "ghost", "key": "email"},
        {"id": "f3", "key": None},
        {"id": "f4", "key": "custom:0"},
        {"id": "f1", "key": "email"},  # a second answer for f1 is ignored
        "junk",
    ]})  # fmt: skip
    bank = AnswerBank(custom=(CustomAnswer(question="Why us?", answer="x"),))
    request = _request(*({"id": f"f{i}", "label": f"Field {i}"} for i in range(1, 5)))
    assert match_fields(fake, request, bank) == {"f1": "phone", "f4": "custom:0"}


def test_match_rejects_a_bad_shape() -> None:
    with pytest.raises(RewriterError):
        match_fields(FakeRewriter({"nope": 1}), _request({"id": "f1", "label": "x"}), AnswerBank())


def test_match_fields_route(client: TestClient, rewriter: FakeRewriter) -> None:
    rewriter.answer = {"matches": [{"id": "q1", "key": "needs_sponsorship"}]}
    body = {"fields": [{"id": "q1", "label": "Will you require sponsorship?", "kind": "radio", "options": ["Yes", "No"]}]}
    response = client.post("/api/ext/match-fields", json=body, headers=pair(client))
    assert response.json() == {"matches": {"q1": "needs_sponsorship"}}


def test_match_fields_needs_ai(home) -> None:
    app = create_app(Settings(home=home, port=PORT), compiler=None, rewriter=None, local=None)
    client = TestClient(app, base_url=f"http://{HOST}")
    response = client.post("/api/ext/match-fields", json={"fields": [{"id": "a", "label": "x"}]}, headers=pair(client))
    assert response.status_code == 503


def test_match_fields_limits_the_request(client: TestClient) -> None:
    many = {"fields": [{"id": f"f{i}", "label": "x"} for i in range(61)]}
    assert client.post("/api/ext/match-fields", json=many, headers=pair(client)).status_code == 422
