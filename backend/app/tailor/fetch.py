"""Read a job posting from its link, so the user doesn't have to copy and paste it.

Links to Greenhouse, Lever, Ashby, Workable and Workday boards are read through each
board's public posting API, which gives the full text and the role (and
usually the company). Any other link, or a board whose API has no answer, is
read as a web page: its schema.org ``JobPosting`` when it has one, else its
visible text. When none of that gives a posting, ``FetchError`` says why and
asks the user to paste it instead.

Besides the AI, these are the only requests the app makes to the internet.
Only http(s) links to public addresses are fetched, checked again on every
redirect. The network transport dials only the addresses checked for that hop
and uses the original host for HTTP and TLS verification.
"""

from __future__ import annotations

import ipaddress
import json
import re
import socket
import time
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Any
from urllib.parse import parse_qs, quote, unquote, urljoin, urlsplit

import httpx

from app.tailor.html_text import html_to_text, read_page, unescaped_html_to_text
from app.tailor.job import guess_job
from app.tailor.posting import MAX_POSTING_CHARS

__all__ = ["FetchError", "FetchedPosting", "PostingFetcher", "Resolver"]

MAX_PAGE_BYTES = 3_000_000
MAX_API_BYTES = 25_000_000  # Ashby only lists a whole board, every description included
MAX_REDIRECTS = 5
MIN_PAGE_CHARS = 200  # less visible text than this is a login wall or an empty shell, not a posting
TIMEOUT = httpx.Timeout(10.0)  # per connect or read
TOTAL_SECONDS = 30.0  # for the whole fetch, redirects included, so a slow trickle can't hold it open
HEADERS = {"user-agent": "Mozilla/5.0 (compatible; tailor)", "accept-language": "en"}
_JSON = "application/json"
_HTML = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5"
_PASTE = "Paste the posting instead."

Resolver = Callable[[str], list[str]]  # host name -> its IP addresses


class FetchError(Exception):
    """The posting could not be read from the link. The message is shown to the user."""


@dataclass(frozen=True)
class FetchedPosting:
    text: str
    company: str | None
    role: str | None
    url: str  # the posting's own link, kept as the application's job link


class _Miss(Exception):
    """A board's API had no usable answer; the page itself is read instead."""


def _resolve(host: str) -> list[str]:
    return [str(info[4][0]) for info in socket.getaddrinfo(host, None)]


def _is_ip(host: str) -> bool:
    try:
        ipaddress.ip_address(host)
    except ValueError:
        return False
    return True


@dataclass(frozen=True)
class _Reply:
    url: str  # where the redirects ended
    status: int
    content_type: str
    body: bytes
    encoding: str

    def text(self) -> str:
        try:
            return self.body.decode(self.encoding, errors="replace")
        except LookupError:  # a charset Python doesn't know
            return self.body.decode("utf-8", errors="replace")


def _remaining(deadline: float) -> float:
    seconds = deadline - time.monotonic()
    if seconds <= 0:
        raise FetchError(f"the page took too long to load. {_PASTE}")
    return seconds


class _PinnedTransport(httpx.HTTPTransport):
    """Use numeric connect targets, with no connection reuse across logical origins."""

    def __init__(self) -> None:
        super().__init__(trust_env=False, limits=httpx.Limits(max_keepalive_connections=0))

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        addresses = request.extensions["tailor_addresses"]
        deadline = request.extensions["tailor_deadline"]
        # httpcore uses sni_hostname for both SNI and certificate hostname verification.
        for address in addresses:
            remaining = _remaining(deadline)
            extensions = {
                "sni_hostname": request.url.raw_host.decode("ascii"),
                "timeout": {name: min(value, remaining)
                            for name, value in request.extensions["timeout"].items()},
            }
            pinned = httpx.Request(request.method, request.url.copy_with(host=address),
                                   headers=request.headers, stream=request.stream, extensions=extensions)
            try:
                return super().handle_request(pinned)
            except (httpx.ConnectError, httpx.ConnectTimeout):
                if address == addresses[-1]:
                    raise
        raise httpx.ConnectError("no verified address", request=request)


class _Web:
    """GETs with redirects followed by hand, so every hop's address is checked first."""

    def __init__(self, client: httpx.Client, resolve: Resolver) -> None:
        self._client = client
        self._resolve = resolve
        self._deadline = time.monotonic() + TOTAL_SECONDS

    def check(self, url: str) -> tuple[httpx.URL, tuple[str, ...]]:
        _remaining(self._deadline)
        try:
            parts = urlsplit(url)
            parsed = httpx.URL(url)
        except (ValueError, httpx.InvalidURL) as exc:
            raise FetchError(f"invalid posting link. {_PASTE}") from exc
        host = parsed.raw_host.decode("ascii")
        if parsed.scheme not in ("http", "https") or not host or parts.username is not None or "\\" in parts.netloc:
            raise FetchError(f"only http(s) links without credentials can be fetched. {_PASTE}")
        try:
            addresses = [ipaddress.ip_address(a) for a in ([host] if _is_ip(host) else self._resolve(host))]
        except (OSError, ValueError) as exc:
            raise FetchError(f"couldn't find {host}. {_PASTE}") from exc
        if not addresses or any(
            not a.is_global or a.is_multicast or a.is_reserved or getattr(a, "scope_id", None) for a in addresses
        ):
            raise FetchError(f"only public web addresses can be fetched, not {host}. {_PASTE}")
        _remaining(self._deadline)
        return parsed, tuple(dict.fromkeys(str(a) for a in addresses))

    def get(self, url: str, accept: str, max_bytes: int = MAX_PAGE_BYTES) -> _Reply:
        for _ in range(MAX_REDIRECTS + 1):
            parsed, addresses = self.check(url)
            try:
                with self._client.stream("GET", parsed, headers={"accept": accept},
                                         extensions={"tailor_addresses": addresses, "tailor_deadline": self._deadline}) as response:
                    _remaining(self._deadline)
                    if response.is_redirect:
                        url = urljoin(url, response.headers["location"])
                        continue
                    body = self._read(response, max_bytes)
                    content_type = response.headers.get("content-type", "")
                    return _Reply(url, response.status_code, content_type, body, response.encoding or "utf-8")
            except (httpx.HTTPError, httpx.InvalidURL) as exc:
                raise FetchError(f"couldn't reach {urlsplit(url).hostname}. {_PASTE}") from exc
        raise FetchError(f"the link redirected too many times. {_PASTE}")

    def _read(self, response: httpx.Response, max_bytes: int) -> bytes:
        chunks: list[bytes] = []
        size = 0
        for chunk in response.iter_bytes():
            _remaining(self._deadline)
            size += len(chunk)
            if size > max_bytes:
                raise FetchError(f"the page is too large to be a job posting. {_PASTE}")
            chunks.append(chunk)
        _remaining(self._deadline)
        return b"".join(chunks)

    def json(self, url: str) -> dict[str, Any]:
        reply = self.get(url, _JSON, MAX_API_BYTES)
        if reply.status != 200:
            raise _Miss
        try:
            data = json.loads(reply.body)
        except (ValueError, RecursionError) as exc:
            raise _Miss from exc
        if not isinstance(data, dict):
            raise _Miss
        return data


def _str(value: Any) -> str | None:
    return value.strip() or None if isinstance(value, str) else None


def _name_from_slug(slug: str) -> str:
    return " ".join(word.capitalize() for word in re.split(r"[-_\s]+", unquote(slug)) if word)


def _posting(*, role: str | None, company: str | None, location: str | None, body: str, url: str | None,
             link: str, slug: str | None = None) -> FetchedPosting:  # fmt: skip
    """A posting laid out like a pasted one: role, company and location, then the body."""
    if not body.strip():
        raise _Miss
    guess = guess_job(body)
    role = role or guess.role
    company = company or guess.company or (_name_from_slug(slug) if slug else None)
    header = "\n".join(line for line in (role, company, location) if line)
    text = f"{header}\n\n{body}" if header else body
    return FetchedPosting(text=text, company=company, role=role, url=url or link)


# ---------- job boards ----------

_GREENHOUSE = re.compile(r"^https?://(?:boards|job-boards)\.greenhouse\.io/(?P<board>[\w-]+)/jobs/(?P<id>\d+)", re.I)
_GREENHOUSE_EMBED = re.compile(r"^https?://(?:boards|job-boards)\.greenhouse\.io/embed/job_app\?", re.I)
_LEVER = re.compile(r"^https?://jobs\.(?P<eu>eu\.)?lever\.co/(?P<company>[\w-]+)/(?P<id>[0-9a-f-]{36})", re.I)
_ASHBY = re.compile(r"^https?://jobs\.ashbyhq\.com/(?P<org>[^/?#]+)/(?P<id>[0-9a-f-]{36})", re.I)
_WORKABLE = re.compile(r"^https?://apply\.workable\.com/(?P<account>[\w-]+)/j/(?P<code>[0-9A-Z]+)", re.I)
_WORKABLE_SHORT = re.compile(r"^https?://apply\.workable\.com/j/[0-9A-Z]+", re.I)
_SLUG = re.compile(r"^[\w-]+$")


def _greenhouse_job(url: str) -> str | None:
    """The Greenhouse API address of the job at ``url``, or None when it isn't a Greenhouse job."""
    if m := _GREENHOUSE.match(url):
        board, job_id = m["board"], m["id"]
    elif _GREENHOUSE_EMBED.match(url):
        query = parse_qs(urlsplit(url).query)
        board, job_id = (query.get("for") or [""])[0], (query.get("token") or [""])[0]
        if not (_SLUG.match(board) and job_id.isdigit()):
            return None
    else:
        return None
    return f"https://boards-api.greenhouse.io/v1/boards/{board}/jobs/{job_id}"


# Application questions the candidate writes an answer to; personal ones (links, visas, pay, dates,
# names, how they heard) are theirs to answer, as the extension's screening filter has it.
_WRITTEN = ("textarea", "input_text")
_PERSONAL = re.compile(
    r"linked\s*in|git\s*hub|website|portfolio|\burl\b|sponsor|authori[sz]|visa|salary|compensation|pay\b|"
    r"start\s*date|notice|relocat|\bname\b|pronoun|e-?mail|phone|address|hear about|referr|gender|race|veteran|disabilit",
    re.I,
)
_STANDARD_FIELDS = {"first_name", "last_name", "email", "phone", "resume", "resume_text", "cover_letter", "cover_letter_text"}
MAX_QUESTIONS = 12


def _written_questions(data: dict[str, Any]) -> tuple[str, ...]:
    found: list[str] = []
    for question in data.get("questions") or []:
        if not isinstance(question, dict):
            continue
        label = " ".join((_str(question.get("label")) or "").split())
        fields = [f for f in question.get("fields") or [] if isinstance(f, dict)]
        if not label or _PERSONAL.search(label) or any(f.get("name") in _STANDARD_FIELDS for f in fields):
            continue
        types = {f.get("type") for f in fields}
        if "textarea" in types or ("input_text" in types and label.endswith("?")):
            found.append(label[:300])
    return tuple(dict.fromkeys(found))[:MAX_QUESTIONS]


def _greenhouse(web: _Web, url: str, link: str) -> FetchedPosting | None:
    api = _greenhouse_job(url)
    if api is None:
        return None
    board = api.split("/boards/")[1].split("/")[0]
    data = web.json(api)
    location = data.get("location")
    return _posting(
        role=_str(data.get("title")),
        company=_str(data.get("company_name")),
        location=_str(location.get("name")) if isinstance(location, dict) else None,
        body=unescaped_html_to_text(_str(data.get("content")) or ""),
        url=_str(data.get("absolute_url")),
        link=link,
        slug=board,
    )


def _lever(web: _Web, url: str, link: str) -> FetchedPosting | None:
    if not (m := _LEVER.match(url)):
        return None
    host = "api.eu.lever.co" if m["eu"] else "api.lever.co"
    data = web.json(f"https://{host}/v0/postings/{m['company']}/{m['id']}")
    sections = [_str(data.get("descriptionPlain")) or html_to_text(_str(data.get("description")) or "")]
    for item in data.get("lists") or []:
        if isinstance(item, dict):
            sections += [_str(item.get("text")), html_to_text(f"<ul>{_str(item.get('content')) or ''}</ul>")]
    sections.append(_str(data.get("additionalPlain")))
    categories = data.get("categories")
    return _posting(
        role=_str(data.get("text")),
        company=None,
        location=_str(categories.get("location")) if isinstance(categories, dict) else None,
        body="\n\n".join(s for s in sections if s),
        url=_str(data.get("hostedUrl")),
        link=link,
        slug=m["company"],
    )


def _ashby(web: _Web, url: str, link: str) -> FetchedPosting | None:
    if not (m := _ASHBY.match(url)):
        return None
    org = unquote(m["org"])
    if org.strip(". ") == "":
        return None
    board = web.json(f"https://api.ashbyhq.com/posting-api/job-board/{quote(org, safe='')}")
    jobs = board.get("jobs")
    job_id = m["id"].lower()
    job = next((j for j in jobs if isinstance(j, dict) and str(j.get("id", "")).lower() == job_id), None) if isinstance(jobs, list) else None
    if job is None:
        raise _Miss
    return _posting(
        role=_str(job.get("title")),
        company=None,
        location=_str(job.get("location")),
        body=_str(job.get("descriptionPlain")) or html_to_text(_str(job.get("descriptionHtml")) or ""),
        url=_str(job.get("jobUrl")),
        link=link,
        slug=org,
    )


def _workable(web: _Web, url: str, link: str) -> FetchedPosting | None:
    if not (m := _WORKABLE.match(url)):
        return None
    account, code = m["account"], m["code"]
    job = web.json(f"https://apply.workable.com/api/v2/accounts/{account}/jobs/{code}")
    try:
        company = _str(web.json(f"https://apply.workable.com/api/v1/accounts/{account}").get("name"))
    except _Miss:
        company = None
    where = job.get("location")
    place = [_str(where.get(key)) for key in ("city", "country")] if isinstance(where, dict) else []
    sections = (html_to_text(_str(job.get(key)) or "") for key in ("description", "requirements", "benefits"))
    return _posting(
        role=_str(job.get("title")),
        company=company,
        location=", ".join(p for p in place if p) or None,
        body="\n\n".join(s for s in sections if s),
        url=f"https://apply.workable.com/{account}/j/{code}/",
        link=link,
    )


_WORKDAY = re.compile(
    r"^https?://(?P<host>(?P<tenant>[\w-]+)\.wd\d+\.myworkdayjobs\.com)/(?:[a-z]{2}-[A-Z]{2}/)?(?P<site>[\w-]+)/job/(?P<path>[^?#]+)"
)


def _workday(web: _Web, url: str, link: str) -> FetchedPosting | None:
    """Workday pages are an empty script shell; its careers site reads the posting from this JSON API."""
    if not (m := _WORKDAY.match(url)):
        return None
    data = web.json(f"https://{m['host']}/wday/cxs/{m['tenant']}/{m['site']}/job/{m['path']}")
    info = data.get("jobPostingInfo")
    if not isinstance(info, dict):
        raise _Miss
    return _posting(
        role=_str(info.get("title")),
        company=_organization(data.get("hiringOrganization")),
        location=_str(info.get("location")),
        body=html_to_text(_str(info.get("jobDescription")) or ""),
        url=_str(info.get("externalUrl")),
        link=link,
    )


_BOARDS = (_greenhouse, _lever, _ashby, _workable, _workday)


# ---------- any other page ----------


def _organization(value: Any) -> str | None:
    return _str(value.get("name")) if isinstance(value, dict) else _str(value)


def _place(value: Any) -> str | None:
    place = value[0] if isinstance(value, list) and value else value
    address = place.get("address") if isinstance(place, dict) else None
    if not isinstance(address, dict):
        return None
    parts = (_str(address.get(key)) for key in ("addressLocality", "addressRegion"))
    return ", ".join(p for p in parts if p) or None


def _read_page(web: _Web, link: str) -> FetchedPosting:
    reply = web.get(link, _HTML)
    if reply.status != 200:
        raise FetchError(f"the page answered {reply.status}. {_PASTE}")
    kind = reply.content_type.split(";", 1)[0].strip().lower()
    if kind and "html" not in kind and kind != "text/plain":
        raise FetchError(f"that link is not a web page. {_PASTE}")
    page = read_page(reply.text())
    if (found := page.job_posting) is not None:
        try:
            return _posting(
                role=_str(found.get("title")),
                company=_organization(found.get("hiringOrganization")),
                location=_place(found.get("jobLocation")),
                body=unescaped_html_to_text(_str(found.get("description")) or ""),
                url=None,
                link=link,
            )
        except _Miss:
            pass  # an empty description: read the page's own text
    if len(page.text) < MIN_PAGE_CHARS:
        raise FetchError(f"couldn't find a job posting on that page (it may need a sign-in). {_PASTE}")
    from_text, from_title = guess_job(page.text), guess_job(page.title or "")
    return FetchedPosting(
        text=page.text,
        company=from_text.company or from_title.company,
        role=from_text.role or from_title.role,
        url=link,
    )


class PostingFetcher:
    """Fetches postings. ``transport`` and ``resolve`` are swapped out in tests, so nothing touches the network."""

    def __init__(self, transport: httpx.BaseTransport | None = None, resolve: Resolver = _resolve) -> None:
        self._transport = transport
        self._resolve = resolve

    def _client(self) -> httpx.Client:
        return httpx.Client(transport=self._transport or _PinnedTransport(), timeout=TIMEOUT, headers=HEADERS,
                            follow_redirects=False, trust_env=False)

    def fetch(self, url: str) -> FetchedPosting:
        link = url.strip()
        with self._client() as client:
            web = _Web(client, self._resolve)
            web.check(link)
            posting = self._read(web, link)
        return replace(posting, text=posting.text[:MAX_POSTING_CHARS])

    def questions(self, url: str | None) -> tuple[str, ...]:
        """The application questions to write an answer to, for a job on a board that lists them
        (Greenhouse); empty for any other link. Raises FetchError when the board can't be read."""
        api = _greenhouse_job(url.strip()) if url else None
        if api is None:
            return ()
        with self._client() as client:
            web = _Web(client, self._resolve)
            web.check(api)
            return _written_questions(web.json(f"{api}?questions=true"))

    @staticmethod
    def _read(web: _Web, link: str) -> FetchedPosting:
        board_url = web.get(link, _HTML).url if _WORKABLE_SHORT.match(link) else link
        for board in _BOARDS:
            try:
                if (posting := board(web, board_url, link)) is not None:
                    return posting
            except _Miss:
                break
        return _read_page(web, link)
