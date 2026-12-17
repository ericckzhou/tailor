"""job_key: one key per job, whichever of its links is used, and never a provider key for a lookalike."""

import socket

import pytest

from app.export.identity import job_key

UUID = "4f6e2b9a-1111-2222-3333-444455556666"

# Each row: links to one job, and the key they all share.
SAME_JOB = [
    ("greenhouse:123", [
        "https://boards.greenhouse.io/acme/jobs/123",
        "https://job-boards.greenhouse.io/acme/jobs/123",
        "https://acme.com/careers?gh_jid=123",
        "https://acme.com/careers/?gh_jid=123&utm_source=x",
        "https://boards.greenhouse.io/embed/job_app?token=123",
    ]),
    ("workday:acme:R12345", [
        "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Toronto/Engineer_R12345",
        "https://acme.wd5.myworkdayjobs.com/External/job/Toronto/Engineer_R12345/apply/applyManually",
        "https://acme.wd5.myworkdayjobs.com/External/job/Engineer_r12345/",
        "https://ACME.wd5.myworkdayjobs.com/fr-CA/External/job/Toronto-ON/Ingenieur_R12345/apply",
    ]),
    ("workday:initech:JR-0042-1", [
        "https://initech.wd1.myworkdayjobs.com/Careers/job/Remote/Analyst_JR-0042-1",
    ]),
    (f"ashby-jid:{UUID}", [
        f"https://acme.com/jobs?ashby_jid={UUID}",
        f"https://acme.com/jobs/?ashby_jid={UUID.upper()}&utm_medium=feed",
    ]),
]

# Keys the WIP already gave, recorded before P4 changed job_key: they must not move.
UNCHANGED = {
    "https://jobs.lever.co/acme/1b2c3d4e-0000-1111-2222-333344445555": "lever:acme:1b2c3d4e-0000-1111-2222-333344445555",
    "https://jobs.lever.co/Acme/1b2c3d4e-0000-1111-2222-333344445555/apply": "lever:acme:1b2c3d4e-0000-1111-2222-333344445555",
    "https://jobs.eu.lever.co/acme/abc-123/": "lever-eu:acme:abc-123",
    f"https://jobs.ashbyhq.com/acme/{UUID}": f"ashby:acme:{UUID}",
    f"https://jobs.ashbyhq.com/acme/{UUID}/application": f"ashby:acme:{UUID}",
    "https://boards.greenhouse.io/acme/jobs/123": "greenhouse:123",
    "https://job-boards.greenhouse.io/acme/jobs/123?utm_source=x": "greenhouse:123",
    "https://boards.greenhouse.io/embed/job_app?token=123": "greenhouse:123",
    "https://boards-api.greenhouse.io/acme/jobs/123": "greenhouse:123",
    "https://example.com/jobs/42?utm_campaign=y&ref=z#frag": "url:example.com/jobs/42?ref=z#frag",
    "http://example.com:8080/jobs/42": "url:example.com:8080/jobs/42?#",
}


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """job_key must never resolve a host: any lookup fails the test."""
    def refuse(*args, **kwargs):
        raise AssertionError("job_key tried to resolve a host")
    monkeypatch.setattr(socket, "getaddrinfo", refuse)
    monkeypatch.setattr(socket, "gethostbyname", refuse)


@pytest.mark.parametrize(("key", "urls"), SAME_JOB, ids=[key for key, _ in SAME_JOB])
def test_every_link_to_one_job_gives_its_key(key, urls):
    assert {job_key(url, "Acme", "Engineer") for url in urls} == {key}


@pytest.mark.parametrize(("url", "key"), UNCHANGED.items())
def test_existing_keys_are_unchanged(url, key):
    assert job_key(url, "Acme", "Engineer") == key


def test_manual_key_is_unchanged():
    assert job_key(None, "Acme Inc.", "Senior Engineer") == "manual:acme inc:senior engineer"


def test_different_jobs_get_different_keys():
    urls = [
        "https://acme.wd5.myworkdayjobs.com/External/job/Toronto/Engineer_R12345",
        "https://acme.wd5.myworkdayjobs.com/External/job/Toronto/Engineer_R12346",  # another requisition
        "https://globex.wd5.myworkdayjobs.com/External/job/Toronto/Engineer_R12345",  # another tenant
        "https://acme.com/careers?gh_jid=124",
        "https://acme.com/careers?gh_jid=123",
        f"https://acme.com/jobs?ashby_jid={UUID[:-1]}7",
    ]
    assert len({job_key(url, "Acme", "Engineer") for url in urls}) == len(urls)


@pytest.mark.parametrize("url", [
    "https://acme.wd5.myworkdayjobs.com.evil/External/job/Toronto/Engineer_R12345",  # lookalike suffix
    "https://myworkdayjobs.com.evil/en-US/External/job/X/Engineer_R12345",
    "https://acme.wd5.myworkdаyjobs.com/External/job/Toronto/Engineer_R12345",  # Cyrillic "а"
    "https://acme.wd５.myworkdayjobs.com/External/job/Toronto/Engineer_R12345",  # full-width digit
    "https://acme.wd5.myworkdayjobs.com:8443/External/job/Toronto/Engineer_R12345",  # non-default port
    "https://acme.com:8443/careers?gh_jid=123",
    "https://acme.wd5.myworkdayjobs.com/External/jobs/Toronto/Engineer_R12345",  # not a job page
    "https://acme.wd5.myworkdayjobs.com/External/job/Toronto/Engineer",  # no requisition
    "https://acme.com/careers?gh_jid=123&gh_jid=124",  # ambiguous
    "https://acme.com/careers?gh_jid=12a",
    "https://acme.com/careers?gh_jid=１２３",  # full-width digits
    "https://acme.com/jobs?ashby_jid=not-a-uuid",
])
def test_lookalikes_and_ambiguous_links_fall_back_to_the_url_key(url):
    assert job_key(url, "Acme", "Engineer").startswith("url:")


@pytest.mark.parametrize("url", [
    "https://user:pass@acme.wd5.myworkdayjobs.com/External/job/Toronto/Engineer_R12345",
    "https://acme.wd5.myworkdayjobs.com@evil.example/External/job/Toronto/Engineer_R12345",
    "https://acme.wd5.myworkdayjobs.com\\@evil.example/External/job/X/Engineer_R12345",
    "https://acme.com/careers?gh_jid=123\n",
    "https://acme.com/careers?gh_jid=1\x0023",
    "javascript://acme.com/careers?gh_jid=123",
])
def test_hostile_links_are_refused(url):
    with pytest.raises(ValueError):
        job_key(url, "Acme", "Engineer")
