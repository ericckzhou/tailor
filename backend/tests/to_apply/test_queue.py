"""The "To apply" queue: storage, API, the extension's route, and saving an application from a queued job."""

import sqlite3

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.export.store import SCHEMA_VERSION
from app.latex.importer import import_resume
from app.main import create_app
from app.profile.store import ProfileStore
from app.tailor.fetch import FetchedPosting, FetchError
from app.to_apply.store import AlreadyQueued, JobQueue, QueueNotFound, same_link

PORT = 8417
UI = {"X-Tailor-Client": "ui"}
EXT_ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop"
FAKE_PDF = b"%PDF-1.5 fake"
POSTING = "Backend Developer\nInitech\n\nWe use Python and PostgreSQL."
LINK = "https://job-boards.greenhouse.io/initech/jobs/1"


class StubFetcher:
    def __init__(self, result) -> None:
        self.result = result
        self.asked: list[str] = []

    def fetch(self, url: str):
        self.asked.append(url)
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


@pytest.fixture
def client(home, sample_tex: str) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, port=PORT), compiler=lambda tex: FAKE_PDF, rewriter=None)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


# -- store ----------------------------------------------------------------------------


def test_empty_queue_lists_nothing_without_creating_the_database(home) -> None:
    assert JobQueue(home).list() == []
    assert not (home / "tailor.db").exists()


def test_add_get_update_remove(home) -> None:
    queue = JobQueue(home)
    item = queue.add(posting=POSTING, company="Initech", role="Backend Developer", job_url=LINK)
    assert item.id.startswith("q_") and not item.applied
    assert queue.get(item.id) == item
    changed = queue.update(item.id, {"role": "Backend Engineer", "nope": "ignored"})
    assert changed.role == "Backend Engineer"
    assert queue.get(item.id).role == "Backend Engineer"
    queue.remove(item.id)
    with pytest.raises(QueueNotFound):
        queue.get(item.id)


def test_same_link_waiting_is_refused_but_applied_one_is_not(home) -> None:
    queue = JobQueue(home)
    first = queue.add(posting=POSTING, company="Initech", role=None, job_url=LINK)
    with pytest.raises(AlreadyQueued):
        queue.add(posting=POSTING, company=None, role=None, job_url=LINK.upper() + "/?gh_src=x")
    queue.mark_applied(first.id, "2026-12-02_initech_backend")
    again = queue.add(posting=POSTING, company=None, role=None, job_url=LINK)
    assert again.id != first.id


def test_jobs_without_links_never_clash(home) -> None:
    queue = JobQueue(home)
    queue.add(posting=POSTING, company=None, role=None, job_url=None)
    queue.add(posting=POSTING, company=None, role=None, job_url=None)
    assert len(queue.list()) == 2


def test_list_puts_waiting_jobs_first(home) -> None:
    queue = JobQueue(home)
    a = queue.add(posting="a", company="A", role=None, job_url=None)
    b = queue.add(posting="b", company="B", role=None, job_url=None)
    c = queue.add(posting="c", company="C", role=None, job_url=None)
    queue.mark_applied(a.id, "app-a")
    assert [i.id for i in queue.list()] == [b.id, c.id, a.id]
    assert queue.get(a.id).application_id == "app-a"


@pytest.mark.parametrize("bad", ["", "q_", "../x", "q_" + "a" * 60, "2026-12-02_acme_swe"])
def test_odd_ids_are_not_found(home, bad: str) -> None:
    JobQueue(home).add(posting="a", company=None, role=None, job_url=None)
    with pytest.raises(QueueNotFound):
        JobQueue(home).get(bad)


def test_same_link() -> None:
    assert same_link("https://x.io/jobs/1/", "HTTPS://x.io/jobs/1?src=li")
    assert not same_link("https://x.io/jobs/1", "https://x.io/jobs/2")
    assert not same_link(None, "https://x.io/jobs/1")


def test_schema_has_the_queue_table(home) -> None:
    JobQueue(home).add(posting="a", company=None, role=None, job_url=None)
    with sqlite3.connect(home / "tailor.db") as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION >= 5
        assert conn.execute("SELECT count(*) FROM queue").fetchone()[0] == 1


def test_older_database_gains_the_queue(home) -> None:
    with sqlite3.connect(home / "tailor.db") as conn:
        conn.execute("CREATE TABLE placeholder (x)")
    # An empty file at version 0 runs every migration, the queue included.
    assert JobQueue(home).add(posting="a", company=None, role=None, job_url=None)


# -- API ------------------------------------------------------------------------------


def test_add_pasted_posting_guesses_company_and_role(client: TestClient) -> None:
    response = client.post("/api/queue", json={"posting": "Company: Initech\nTitle: Backend Developer\n\nPython"}, headers=UI)
    assert response.status_code == 201
    item = response.json()
    assert (item["company"], item["role"]) == ("Initech", "Backend Developer")
    listed = client.get("/api/queue", headers=UI).json()["items"]
    assert [i["id"] for i in listed] == [item["id"]]
    assert "posting" not in listed[0] and listed[0]["posting_chars"] > 0
    assert client.get(f"/api/queue/{item['id']}", headers=UI).json()["posting"].startswith("Company: Initech")


def test_add_link_reads_the_posting(client: TestClient) -> None:
    stub = StubFetcher(FetchedPosting(text=POSTING, company="Initech", role="Backend Developer", url=LINK))
    client.app.state.posting_fetcher = stub
    response = client.post("/api/queue", json={"job_url": "https://boards.greenhouse.io/initech/jobs/1"}, headers=UI)
    assert response.status_code == 201
    item = response.json()
    assert (item["company"], item["role"], item["job_url"], item["posting"]) == ("Initech", "Backend Developer", LINK, POSTING)
    assert stub.asked == ["https://boards.greenhouse.io/initech/jobs/1"]


def test_given_names_win_over_the_fetched_ones(client: TestClient) -> None:
    client.app.state.posting_fetcher = StubFetcher(FetchedPosting(text=POSTING, company="Initech", role=None, url=LINK))
    item = client.post("/api/queue", json={"job_url": LINK, "company": "Initrode", "role": "SRE"}, headers=UI).json()
    assert (item["company"], item["role"]) == ("Initrode", "SRE")


def test_unreadable_link_explains_and_queues_nothing(client: TestClient) -> None:
    client.app.state.posting_fetcher = StubFetcher(FetchError("the page answered 404. Paste the posting instead."))
    response = client.post("/api/queue", json={"job_url": LINK}, headers=UI)
    assert response.status_code == 422
    assert response.json() == {"detail": "the page answered 404. Paste the posting instead."}
    assert client.get("/api/queue", headers=UI).json() == {"items": []}


def test_duplicate_link_is_a_conflict(client: TestClient) -> None:
    body = {"job_url": LINK, "posting": POSTING, "company": "Initech"}
    assert client.post("/api/queue", json=body, headers=UI).status_code == 201
    response = client.post("/api/queue", json=body, headers=UI)
    assert response.status_code == 409
    assert response.json()["detail"] == "Initech is already in your queue"


@pytest.mark.parametrize(
    "body",
    [{}, {"posting": "   "}, {"job_url": "ftp://x"}, {"posting": "x", "company": "a\nb"}, {"posting": "x", "extra": 1},
     {"posting": "x" * 100_001}],
)  # fmt: skip
def test_bad_bodies_are_refused(client: TestClient, body: dict) -> None:
    assert client.post("/api/queue", json=body, headers=UI).status_code == 422


def test_update_and_remove(client: TestClient) -> None:
    item = client.post("/api/queue", json={"posting": POSTING}, headers=UI).json()
    updated = client.put(f"/api/queue/{item['id']}", json={"company": "Initech", "posting": None}, headers=UI)
    assert updated.status_code == 200
    assert updated.json()["company"] == "Initech" and updated.json()["posting"] == POSTING
    assert client.post(f"/api/queue/{item['id']}/remove", json={}, headers=UI).json() == {"removed": item["id"]}
    assert client.get(f"/api/queue/{item['id']}", headers=UI).status_code == 404
    assert client.post(f"/api/queue/{item['id']}/remove", json={}, headers=UI).status_code == 404


def test_queue_needs_the_ui_header(client: TestClient) -> None:
    assert client.post("/api/queue", json={"posting": POSTING}).status_code == 403


def test_saving_an_application_marks_the_job_applied(client: TestClient) -> None:
    item = client.post("/api/queue", json={"posting": POSTING, "company": "Initech", "role": "Backend Developer"}, headers=UI).json()
    body = {"company": "Initech", "role": "Backend Developer", "date": "2026-12-02", "posting": POSTING, "queue_id": item["id"]}
    created = client.post("/api/applications", json=body, headers=UI)
    assert created.status_code == 201
    queued = client.get(f"/api/queue/{item['id']}", headers=UI).json()
    assert queued["application_id"] == created.json()["id"] and queued["applied_at"]
    assert client.get(f"/api/applications/{queued['application_id']}/resume.pdf", headers=UI).status_code == 200


def test_saving_for_a_removed_job_still_saves(client: TestClient) -> None:
    body = {"company": "Initech", "role": "Backend Developer", "date": "2026-12-02", "queue_id": "q_gone12345"}
    assert client.post("/api/applications", json=body, headers=UI).status_code == 201


# -- the extension ----------------------------------------------------------------------


def pair(client: TestClient) -> dict[str, str]:
    token = client.post("/api/extension/pair", json={}, headers=UI).json()["token"]
    return {"Authorization": f"Bearer {token}", "Origin": EXT_ORIGIN}


def test_extension_queues_the_page(client: TestClient) -> None:
    auth = pair(client)
    page = {"url": LINK, "title": "Backend Developer", "company": "Initech", "text": POSTING}
    response = client.post("/api/ext/queue", json=page, headers=auth)
    assert response.status_code == 201
    assert response.json()["company"] == "Initech"
    assert client.post("/api/ext/queue", json=page, headers=auth).status_code == 409
    assert client.post("/api/ext/queue", json=page).status_code in (401, 403)
