"""Canonical local dedupe identities; this module never resolves or opens a URL.

Keys by provider:
- ``greenhouse:<id>``: Greenhouse boards, its embed, and any page carrying ``gh_jid=<id>``.
- ``lever:``/``lever-eu:``/``ashby:<board>:<id>``: the providers' own hosted pages.
- ``ashby-jid:<uuid>``: a company page embedding Ashby with ``ashby_jid=<uuid>``. The board isn't in
  such a URL, so this key differs from the ``ashby:`` one for the same job; only the duplicate
  warning (``find_earlier``) links the two.
- ``workday:<tenant>:<requisition>``: ``<tenant>.wd<N>.myworkdayjobs.com`` job and apply pages.
- ``url:...``: anything else, keeping every query value but marketing tags.
- ``manual:<company>:<role>``: a job without a link.
"""

import re
from urllib.parse import parse_qsl, urlencode, urlsplit

_WORKDAY_HOST = re.compile(r"[a-z0-9-]+\.wd[0-9]+\.myworkdayjobs\.com", re.ASCII)
_LOCALE = re.compile(r"[a-z]{2}(-[a-z]{2})?", re.ASCII | re.IGNORECASE)
# "<title>_<requisition>", e.g. Engineer_R12345, Engineer_JR-0042, Engineer_R12345-1
_WORKDAY_SLUG = re.compile(r".*_([a-z]{0,4}-?[0-9]{3,}(?:-[0-9]+)?)", re.ASCII | re.IGNORECASE)
_DIGITS = re.compile(r"[0-9]+", re.ASCII)
_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.ASCII | re.IGNORECASE)


def _label(text: str) -> str:
    return " ".join(re.findall(r"\w+", text.casefold()))


def _only(params: list[tuple[str, str]], name: str, pattern: re.Pattern[str]) -> str | None:
    """The value of query parameter ``name`` if it is given (once, or repeated with the same value) and matches."""
    values = {v for k, v in params if k == name}
    if len(values) != 1:
        return None
    value = values.pop()
    return value if pattern.fullmatch(value) else None


def _workday_requisition(segments: list[str]) -> str | None:
    """The requisition in a Workday path ``[<locale>/]<site>/job/[<location>/...]<title>_<REQ>[/apply[/...]]``."""
    if segments and _LOCALE.fullmatch(segments[0]):
        segments = segments[1:]
    if len(segments) < 3 or not segments[0] or segments[1] != "job":
        return None
    rest = segments[2:]
    if "apply" in rest:
        rest = rest[: rest.index("apply")]
    if not rest:
        return None
    match = _WORKDAY_SLUG.fullmatch(rest[-1])
    return match.group(1).upper() if match else None


def job_key(url: str | None, company: str, role: str, *, embedded_aliases: bool = True) -> str:
    if not url:
        labels = (_label(company), _label(role))
        if not all(labels):
            raise ValueError("a job without a URL needs identifiable company and role names")
        return f"manual:{labels[0]}:{labels[1]}"
    if any(ord(ch) < 33 or ord(ch) == 127 or ch == "\\" for ch in url):
        raise ValueError("invalid job URL")
    p = urlsplit(url)
    port = p.port  # validate even if we recognize the provider later
    host = (p.hostname or "").rstrip(".").lower()
    if p.scheme not in {"http", "https"} or not host or p.username is not None or p.password is not None:
        raise ValueError("a job URL must be HTTP(S) without credentials")
    segments = p.path.strip("/").split("/")
    params = parse_qsl(p.query, keep_blank_values=True, max_num_fields=100)
    if port in {None, 80 if p.scheme == "http" else 443}:
        if host in {"boards.greenhouse.io", "job-boards.greenhouse.io", "boards-api.greenhouse.io"}:
            if len(segments) == 3 and segments[1] == "jobs" and segments[2].isdigit():
                return f"greenhouse:{segments[2]}"  # Greenhouse's hosted embed uses the same global id
            if segments == ["embed", "job_app"]:
                ids = {v for k, v in params if k == "token" and v.isdigit()}
                if len(ids) == 1:
                    return f"greenhouse:{ids.pop()}"
        if host in {"jobs.lever.co", "jobs.eu.lever.co", "jobs.ashbyhq.com"}:
            if len(segments) in {2, 3} and all(segments[:2]) and (len(segments) == 2 or segments[2] in {"apply", "application"}):
                provider = {"jobs.lever.co": "lever", "jobs.eu.lever.co": "lever-eu", "jobs.ashbyhq.com": "ashby"}[host]
                return f"{provider}:{segments[0].lower()}:{segments[1]}"
        if _WORKDAY_HOST.fullmatch(host):
            requisition = _workday_requisition(segments)
            if requisition:
                return f"workday:{host.split('.', 1)[0]}:{requisition}"
        # Company career pages that embed a provider's board name the job in the query.
        if embedded_aliases:
            if gh_jid := _only(params, "gh_jid", _DIGITS):
                return f"greenhouse:{gh_jid}"
            if ashby_jid := _only(params, "ashby_jid", _UUID):
                return f"ashby-jid:{ashby_jid.lower()}"
    # Do not discard arbitrary query params or fragments: either can carry the requisition.
    # Only remove known marketing keys. Other custom boards use this conservative fallback.
    query = urlencode(sorted((k, v) for k, v in params if not k.lower().startswith("utm_") and k.lower() not in {"fbclid", "gclid"}))
    authority = f"[{host}]" if ":" in host else host
    if port is not None and port != (80 if p.scheme == "http" else 443):
        authority += f":{port}"
    return f"url:{authority}{p.path.rstrip('/') or '/'}?{query}#{p.fragment}"
