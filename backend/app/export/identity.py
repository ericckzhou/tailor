"""Canonical local dedupe identities; this module never resolves or opens a URL."""

import re
from urllib.parse import parse_qsl, urlencode, urlsplit


def _label(text: str) -> str:
    return " ".join(re.findall(r"\w+", text.casefold()))


def job_key(url: str | None, company: str, role: str) -> str:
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
    # Do not discard arbitrary query params or fragments: either can carry the requisition.
    # Only remove known marketing keys. Workday/custom boards use this conservative fallback.
    query = urlencode(sorted((k, v) for k, v in params if not k.lower().startswith("utm_") and k.lower() not in {"fbclid", "gclid"}))
    authority = f"[{host}]" if ":" in host else host
    if port is not None and port != (80 if p.scheme == "http" else 443):
        authority += f":{port}"
    return f"url:{authority}{p.path.rstrip('/') or '/'}?{query}#{p.fragment}"
