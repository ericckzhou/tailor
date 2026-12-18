"""Reading a posting from its link. Every response is replayed from tests/fixtures/postings: no network."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest

from app.tailor.fetch import FetchError, PostingFetcher
from app.tailor.posting import MAX_POSTING_CHARS

POSTINGS = Path(__file__).resolve().parents[1] / "fixtures" / "postings"
PUBLIC = "93.184.216.34"


def fixture(name: str) -> str:
    return (POSTINGS / name).read_text(encoding="utf-8")


def json_reply(name: str) -> httpx.Response:
    return httpx.Response(200, text=fixture(name), headers={"content-type": "application/json"})


def html_reply(name_or_text: str, status: int = 200) -> httpx.Response:
    text = fixture(name_or_text) if name_or_text.endswith(".html") else name_or_text
    return httpx.Response(status, text=text, headers={"content-type": "text/html; charset=utf-8"})


class Web:
    """Answers each URL from ``routes``; anything else is a 404. Records what was asked for."""

    def __init__(self, routes: dict[str, httpx.Response]) -> None:
        self.routes = routes
        self.asked: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        self.asked.append(url)
        return self.routes.get(url, httpx.Response(404, text="not found"))


def fetcher(routes: dict[str, httpx.Response], addresses: dict[str, str] | None = None) -> tuple[PostingFetcher, Web]:
    web = Web(routes)
    lookup = addresses or {}
    return PostingFetcher(transport=httpx.MockTransport(web), resolve=lambda host: [lookup.get(host, PUBLIC)]), web


GREENHOUSE_API = "https://boards-api.greenhouse.io/v1/boards/initech/jobs/4012345"


@pytest.mark.parametrize(
    "url",
    [
        "https://boards.greenhouse.io/initech/jobs/4012345",
        "https://job-boards.greenhouse.io/initech/jobs/4012345?gh_src=abc",
        "https://boards.greenhouse.io/embed/job_app?for=initech&token=4012345",
    ],
)
def test_greenhouse(url: str) -> None:
    fetch, web = fetcher({GREENHOUSE_API: json_reply("greenhouse_job.json")})
    posting = fetch.fetch(url)
    assert web.asked == [GREENHOUSE_API]
    assert posting.company == "Initech"
    assert posting.role == "Backend Developer"
    assert posting.url == "https://job-boards.greenhouse.io/initech/jobs/4012345"
    lines = posting.text.splitlines()
    assert lines[:3] == ["Backend Developer", "Initech", "Toronto, ON"]
    assert "You will build the APIs behind our TPS report pipeline & keep them fast." in lines
    assert "- 3+ years with Python and FastAPI" in lines
    assert "Requirements" in lines and "Nice to have" in lines
    assert "<" not in posting.text and "&amp;" not in posting.text


def test_lever() -> None:
    api = "https://api.lever.co/v0/postings/globex/5ac21346-8e0c-4494-8e7a-3eb92ff77902"
    fetch, web = fetcher({api: json_reply("lever_posting.json")})
    posting = fetch.fetch("https://jobs.lever.co/globex/5ac21346-8e0c-4494-8e7a-3eb92ff77902/apply")
    assert web.asked == [api]
    assert (posting.company, posting.role) == ("Globex", "Data Analyst")
    assert posting.url == "https://jobs.lever.co/globex/5ac21346-8e0c-4494-8e7a-3eb92ff77902"
    lines = posting.text.splitlines()
    assert lines[:3] == ["Data Analyst", "Globex", "Remote, Canada"]
    for line in ("At Globex, we turn data into decisions.", "What you'll need", "- SQL and Python", "Bonus points", "- dbt", "We offer remote work."):
        assert line in lines


def test_lever_eu_and_company_from_the_link() -> None:
    api = "https://api.eu.lever.co/v0/postings/acme-corp/5ac21346-8e0c-4494-8e7a-3eb92ff77902"
    body = fixture("lever_posting.json").replace("At Globex, we", "We")
    fetch, _ = fetcher({api: httpx.Response(200, text=body, headers={"content-type": "application/json"})})
    posting = fetch.fetch("https://jobs.eu.lever.co/acme-corp/5ac21346-8e0c-4494-8e7a-3eb92ff77902")
    assert posting.company == "Acme Corp"


def test_ashby_finds_the_job_on_the_board() -> None:
    api = "https://api.ashbyhq.com/posting-api/job-board/hooli"
    fetch, web = fetcher({api: json_reply("ashby_board.json")})
    posting = fetch.fetch("https://jobs.ashbyhq.com/hooli/9f8e7d6c-5b4a-3210-fedc-ba9876543210/application")
    assert web.asked == [api]
    assert (posting.company, posting.role) == ("Hooli", "Platform Engineer")
    assert posting.url == "https://jobs.ashbyhq.com/hooli/9f8e7d6c-5b4a-3210-fedc-ba9876543210"
    assert posting.text.splitlines()[:3] == ["Platform Engineer", "Hooli", "Remote"]
    assert "- Go and Kubernetes" in posting.text


def test_ashby_job_missing_from_the_board_falls_back_to_the_page() -> None:
    url = "https://jobs.ashbyhq.com/hooli/00000000-0000-0000-0000-000000000000"
    fetch, web = fetcher(
        {"https://api.ashbyhq.com/posting-api/job-board/hooli": json_reply("ashby_board.json"), url: html_reply("page_login.html")}
    )
    with pytest.raises(FetchError, match="(?i)paste"):
        fetch.fetch(url)
    assert web.asked[-1] == url


WORKABLE_JOB = "https://apply.workable.com/api/v2/accounts/umbrella/jobs/AB12CD34EF"
WORKABLE_ACCOUNT = "https://apply.workable.com/api/v1/accounts/umbrella"


def test_workable() -> None:
    fetch, web = fetcher({WORKABLE_JOB: json_reply("workable_job.json"), WORKABLE_ACCOUNT: json_reply("workable_account.json")})
    posting = fetch.fetch("https://apply.workable.com/umbrella/j/AB12CD34EF/")
    assert web.asked == [WORKABLE_JOB, WORKABLE_ACCOUNT]
    assert (posting.company, posting.role) == ("Umbrella Labs", "Machine Learning Engineer")
    assert posting.url == "https://apply.workable.com/umbrella/j/AB12CD34EF/"
    lines = posting.text.splitlines()
    assert lines[:3] == ["Machine Learning Engineer", "Umbrella Labs", "Paris, France"]
    assert "At Umbrella, we build models that help people." in lines
    assert "- PyTorch" in lines


def test_workable_short_link_follows_its_redirect() -> None:
    short = "https://apply.workable.com/j/AB12CD34EF"
    redirect = httpx.Response(301, headers={"location": "https://apply.workable.com/umbrella/j/AB12CD34EF"})
    fetch, _ = fetcher(
        {short: redirect, WORKABLE_JOB: json_reply("workable_job.json"), WORKABLE_ACCOUNT: json_reply("workable_account.json")}
    )
    assert fetch.fetch(short).company == "Umbrella Labs"


def test_workable_without_the_account_name_guesses_it() -> None:
    fetch, _ = fetcher({WORKABLE_JOB: json_reply("workable_job.json")})
    assert fetch.fetch("https://apply.workable.com/umbrella/j/AB12CD34EF").company == "Umbrella"


WORKDAY_API = "https://initech.wd3.myworkdayjobs.com/wday/cxs/initech/initech_careers/job/Toronto-Ontario/Associate-Software-Engineer_R_123"


@pytest.mark.parametrize(
    "url",
    [
        "https://initech.wd3.myworkdayjobs.com/initech_careers/job/Toronto-Ontario/Associate-Software-Engineer_R_123?jr_id=abc",
        "https://initech.wd3.myworkdayjobs.com/en-US/initech_careers/job/Toronto-Ontario/Associate-Software-Engineer_R_123",
    ],
)
def test_workday(url: str) -> None:
    fetch, web = fetcher({WORKDAY_API: json_reply("workday_job.json")})
    posting = fetch.fetch(url)
    assert web.asked == [WORKDAY_API]
    assert (posting.company, posting.role) == ("Initech Bank", "Associate Software Engineer")
    assert posting.url.endswith("/initech_careers/job/Toronto-Ontario/Associate-Software-Engineer_R_123")
    lines = posting.text.splitlines()
    assert lines[:3] == ["Associate Software Engineer", "Initech Bank", "Toronto, Ontario"]
    assert "You will build tools that track software licences & usage." in lines
    assert "- Python and SQL" in lines


def test_board_api_failure_falls_back_to_the_page() -> None:
    url = "https://boards.greenhouse.io/initech/jobs/4012345"
    fetch, web = fetcher({GREENHOUSE_API: httpx.Response(500, text="oops"), url: html_reply("page_jsonld.html")})
    posting = fetch.fetch(url)
    assert web.asked == [GREENHOUSE_API, url]
    assert posting.role == "Import/Export Analyst"


def test_page_with_structured_posting() -> None:
    url = "https://careers.vandelay.example/jobs/42"
    fetch, _ = fetcher({url: html_reply("page_jsonld.html")})
    posting = fetch.fetch(url)
    assert (posting.company, posting.role, posting.url) == ("Vandelay Industries", "Import/Export Analyst", url)
    lines = posting.text.splitlines()
    assert lines[:3] == ["Import/Export Analyst", "Vandelay Industries", "New York, NY"]
    assert "Track latex shipments." in lines and "- Excel" in lines and "- SQL" in lines


def test_plain_page_keeps_the_text_and_drops_page_chrome() -> None:
    url = "https://piedpiper.example/careers/senior-swe"
    fetch, _ = fetcher({url: html_reply("page_plain.html")})
    posting = fetch.fetch(url)
    assert (posting.company, posting.role) == ("Pied Piper", "Senior Software Engineer")
    lines = posting.text.splitlines()
    assert lines[0] == "Senior Software Engineer"
    assert "- 5+ years of experience with C++ or Rust" in lines
    for chrome in ("do not include me", "color: red", "All jobs", "Apply now", "Privacy policy"):
        assert chrome not in posting.text


def test_follows_redirects() -> None:
    url = "https://short.example/x"
    final = "https://piedpiper.example/careers/senior-swe"
    fetch, web = fetcher({url: httpx.Response(302, headers={"location": final}), final: html_reply("page_plain.html")})
    posting = fetch.fetch(url)
    assert web.asked == [url, final]
    assert posting.url == url  # the link the user gave


def test_long_posting_is_cut_to_the_limit() -> None:
    url = "https://long.example/job"
    body = "<h1>Data Engineer</h1>" + "<p>" + "Spark and SQL pipelines. " * 4000 + "</p>"
    fetch, _ = fetcher({url: html_reply(body)})
    assert len(fetch.fetch(url).text) == MAX_POSTING_CHARS


@pytest.mark.parametrize(
    ("routes", "message"),
    [
        ({"https://jobs.example/1": html_reply("page_login.html")}, "couldn't find a job posting"),
        ({"https://jobs.example/1": html_reply("page_plain.html", status=999)}, "999"),
        ({}, "404"),
        ({"https://jobs.example/1": httpx.Response(200, content=b"%PDF-1.5", headers={"content-type": "application/pdf"})}, "not a web page"),
    ],
)
def test_unreadable_pages_ask_for_a_paste(routes: dict, message: str) -> None:
    fetch, _ = fetcher(routes)
    with pytest.raises(FetchError, match=message) as caught:
        fetch.fetch("https://jobs.example/1")
    assert "paste" in str(caught.value).lower()


def test_network_failure() -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    fetch = PostingFetcher(transport=httpx.MockTransport(refuse), resolve=lambda host: [PUBLIC])
    with pytest.raises(FetchError, match="couldn't reach"):
        fetch.fetch("https://jobs.example/1")


def test_oversized_page() -> None:
    url = "https://jobs.example/huge"
    fetch, _ = fetcher({url: html_reply("<p>" + "x" * 5_000_000 + "</p>")})
    with pytest.raises(FetchError, match="too large"):
        fetch.fetch(url)


def test_too_many_redirects() -> None:
    loop = httpx.Response(302, headers={"location": "https://loop.example/a"})
    fetch, _ = fetcher({"https://loop.example/a": loop})
    with pytest.raises(FetchError, match="redirect"):
        fetch.fetch("https://loop.example/a")


@pytest.mark.parametrize("url", ["ftp://jobs.example/1", "file:///etc/passwd", "jobs.example/1", "https://"])
def test_only_web_links(url: str) -> None:
    fetch, web = fetcher({})
    with pytest.raises(FetchError, match="http"):
        fetch.fetch(url)
    assert web.asked == []


@pytest.mark.parametrize(
    ("url", "addresses"),
    [
        ("http://127.0.0.1:8417/api/profile", {}),
        ("http://localhost:8417/", {"localhost": "127.0.0.1"}),
        ("http://router.lan/", {"router.lan": "192.168.1.1"}),
        ("http://[::1]/", {}),
        ("http://metadata.example/", {"metadata.example": "169.254.169.254"}),
    ],
)
def test_refuses_local_and_private_addresses(url: str, addresses: dict[str, str]) -> None:
    fetch, web = fetcher({}, addresses)
    with pytest.raises(FetchError, match="public"):
        fetch.fetch(url)
    assert web.asked == []


def test_refuses_a_redirect_to_a_private_address() -> None:
    url = "https://jobs.example/1"
    fetch, web = fetcher({url: httpx.Response(302, headers={"location": "http://10.0.0.5/admin"})})
    with pytest.raises(FetchError, match="public"):
        fetch.fetch(url)
    assert web.asked == [url]


def test_unknown_host() -> None:
    def no_such_host(host: str) -> list[str]:
        raise OSError("getaddrinfo failed")

    fetch = PostingFetcher(transport=httpx.MockTransport(Web({})), resolve=no_such_host)
    with pytest.raises(FetchError, match="couldn't find"):
        fetch.fetch("https://nowhere.example/1")


def test_a_large_board_is_still_read() -> None:
    import json

    board = json.loads(fixture("ashby_board.json"))
    board["jobs"].insert(0, {"id": "filler", "title": "Other", "descriptionPlain": "x" * 4_000_000})
    api = "https://api.ashbyhq.com/posting-api/job-board/hooli"
    fetch, _ = fetcher({api: httpx.Response(200, json=board)})
    assert fetch.fetch("https://jobs.ashbyhq.com/hooli/9f8e7d6c-5b4a-3210-fedc-ba9876543210").role == "Platform Engineer"


def test_deeply_nested_json_falls_back_to_the_page() -> None:
    url = "https://boards.greenhouse.io/initech/jobs/4012345"
    nested = httpx.Response(200, text="[" * 100_000, headers={"content-type": "application/json"})
    fetch, web = fetcher({GREENHOUSE_API: nested, url: html_reply("page_jsonld.html")})
    assert fetch.fetch(url).role == "Import/Export Analyst"


def test_an_unknown_charset_is_read_as_utf8() -> None:
    url = "https://jobs.example/1"
    body = fixture("page_plain.html").encode("utf-8")
    fetch, _ = fetcher({url: httpx.Response(200, content=body, headers={"content-type": "text/html; charset=bogus"})})
    assert fetch.fetch(url).role == "Senior Software Engineer"


@pytest.mark.parametrize(
    "url",
    [
        "https://jobs.ashbyhq.com/../9f8e7d6c-5b4a-3210-fedc-ba9876543210",
        "https://jobs.lever.co/../5ac21346-8e0c-4494-8e7a-3eb92ff77902",
    ],
)
def test_dot_board_names_never_reach_the_api(url: str) -> None:
    fetch, web = fetcher({})
    with pytest.raises(FetchError):
        fetch.fetch(url)
    assert not any("api." in asked for asked in web.asked)


def test_odd_characters_in_a_board_name_stay_in_one_path_segment() -> None:
    fetch, web = fetcher({})
    with pytest.raises(FetchError):
        fetch.fetch("https://jobs.ashbyhq.com/a b\c%2F..%2Fx/9f8e7d6c-5b4a-3210-fedc-ba9876543210")
    assert web.asked[0] == "https://api.ashbyhq.com/posting-api/job-board/a%20b%5Cc%2F..%2Fx"


def test_gives_up_after_the_total_time_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    import app.tailor.fetch as fetch_module

    monkeypatch.setattr(fetch_module, "TOTAL_SECONDS", -1.0)
    url = "https://jobs.example/1"
    fetch, _ = fetcher({url: html_reply("page_plain.html")})
    with pytest.raises(FetchError, match="too long"):
        fetch.fetch(url)


def test_ignores_proxy_settings_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    """A proxy would resolve hosts itself, past the check on private addresses."""
    import app.tailor.fetch as fetch_module

    made: list[dict] = []
    real = httpx.Client

    def client(**kwargs):
        made.append(kwargs)
        return real(**kwargs)

    monkeypatch.setattr(fetch_module.httpx, "Client", client)
    url = "https://jobs.example/1"
    fetch, _ = fetcher({url: html_reply("page_plain.html")})
    fetch.fetch(url)
    assert made and all(kwargs.get("trust_env") is False for kwargs in made)


GREENHOUSE_QUESTIONS = {
    "title": "Backend Developer",
    "questions": [
        {"label": "First Name", "required": True, "fields": [{"name": "first_name", "type": "input_text"}]},
        {"label": "Resume/CV", "required": True, "fields": [{"name": "resume", "type": "input_file"}, {"name": "resume_text", "type": "textarea"}]},
        {"label": "LinkedIn Profile", "required": False, "fields": [{"name": "question_1", "type": "input_text"}]},
        {"label": "Why are you interested in Initech?", "required": True, "fields": [{"name": "question_2", "type": "textarea"}]},
        {"label": "What's a project you're proud of?", "required": False, "fields": [{"name": "question_3", "type": "input_text"}]},
        {"label": "Will you require visa sponsorship?", "required": True, "fields": [{"name": "question_4", "type": "textarea"}]},
        {"label": "Which office do you prefer?", "required": True, "fields": [{"name": "question_5", "type": "multi_value_single_select"}]},
        {"label": "Preferred name", "required": False, "fields": [{"name": "question_6", "type": "input_text"}]},
    ],
}


def test_greenhouse_questions_keeps_the_ones_to_write() -> None:
    reply = httpx.Response(200, json=GREENHOUSE_QUESTIONS)
    fetch, web = fetcher({f"{GREENHOUSE_API}?questions=true": reply})
    asked = fetch.questions("https://job-boards.greenhouse.io/initech/jobs/4012345?gh_src=abc")
    assert asked == ("Why are you interested in Initech?", "What's a project you're proud of?")
    assert web.asked == [f"{GREENHOUSE_API}?questions=true"]


def test_questions_are_empty_off_greenhouse() -> None:
    fetch, web = fetcher({})
    assert fetch.questions("https://jobs.lever.co/initech/1") == ()
    assert fetch.questions(None) == ()
    assert web.asked == []


def test_transport_dials_the_validated_address_with_original_tls_name(monkeypatch):
    first = "https://jobs.example/1"
    redirected = "https://other.example:8443/job"
    requested = []

    def send(_, request):
        requested.append((request.url.host, request.headers["host"], request.extensions.get("sni_hostname")))
        if request.url.path == "/1":
            return httpx.Response(302, headers={"location": redirected})
        return html_reply("page_plain.html")

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", send)
    fetch = PostingFetcher(resolve=lambda host: [PUBLIC if host == "jobs.example" else "2606:4700:4700::1111"])
    assert fetch.fetch(first).url == first
    assert requested == [
        (PUBLIC, "jobs.example", "jobs.example"),
        ("2606:4700:4700::1111", "other.example:8443", "other.example"),
    ]


def test_tcp_connection_uses_only_a_numeric_destination(monkeypatch):
    import socket

    connections = []

    def unavailable(address, *args, **kwargs):
        connections.append(address)
        raise OSError("fixture records the address without opening a socket")

    monkeypatch.setattr(socket, "create_connection", unavailable)
    fetch = PostingFetcher(resolve=lambda host: [PUBLIC])
    with pytest.raises(FetchError, match="couldn't reach"):
        fetch.fetch("https://jobs.example/1")
    assert connections == [(PUBLIC, 443)]
