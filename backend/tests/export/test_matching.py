"""Spotting an application the user already made: the same company and a similar role, or the same posting link."""

from __future__ import annotations

import pytest

from app.export.archive import ApplicationRecord
from app.export.matching import find_earlier, normalize_company, normalize_url, similar_roles


def record(company: str, role: str, *, id: str = "2026-11-20_x_y", job_url: str | None = None, date: str = "2026-11-20") -> ApplicationRecord:
    return ApplicationRecord(
        id=id, company=company, role=role, date=date, job_url=job_url, created_at="2026-11-20T10:00:00Z",
        profile_version="v", pdf_filename="A-B-Resume.pdf", pdf_title="t", pdf_sha256="0" * 64,
    )  # fmt: skip


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("Acme, Inc.", "acme"),
        ("ACME Inc", "Acme Incorporated"),
        ("Initech LLC", "Initech"),
        ("Globex Corporation", "Globex Corp."),
        ("Société Générale", "Societe Generale"),
        ("The Vandelay Company", "Vandelay Co"),
        ("Hooli GmbH", "  Hooli  "),
        ("Pied-Piper", "Pied Piper"),
    ],
)
def test_same_company(a: str, b: str) -> None:
    assert normalize_company(a) == normalize_company(b)


@pytest.mark.parametrize(("a", "b"), [("Acme", "Acme Analytics"), ("Meta", "Metabase"), ("Co", "Coinbase")])
def test_different_companies(a: str, b: str) -> None:
    assert normalize_company(a) != normalize_company(b)


def test_a_company_made_only_of_suffix_words_is_kept() -> None:
    assert normalize_company("The Company") == "the company"


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("Backend Developer", "backend developer"),
        ("Sr. Software Engineer", "Senior Software Engineer"),
        ("SWE Intern", "Software Engineer Intern"),
        ("Software Engineer - Backend", "Software Engineer, Backend"),
        ("Backend Developer", "Backend Developer II"),
        ("Data Analyst (Remote)", "Data Analyst"),
        ("Full-Stack Developer", "Full Stack Developer"),
        ("Engineer, Platform", "Platform Engineer"),
    ],
)
def test_similar_roles(a: str, b: str) -> None:
    assert similar_roles(a, b)


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("Backend Developer", "Frontend Developer"),
        ("Data Analyst", "Data Engineer"),
        ("Software Engineer", "Engineering Manager"),
        ("Product Designer", "Product Manager"),
        ("", "Data Analyst"),
    ],
)
def test_different_roles(a: str, b: str) -> None:
    assert not similar_roles(a, b)


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("https://boards.greenhouse.io/initech/jobs/4012345", "http://boards.greenhouse.io/initech/jobs/4012345/"),
        ("https://jobs.lever.co/globex/5ac2/apply", "https://jobs.lever.co/globex/5ac2"),
        ("https://jobs.ashbyhq.com/hooli/9f8e/application?utm_source=x", "https://JOBS.ashbyhq.com/hooli/9f8e"),
        ("https://www.acme.example/careers/42#apply", "https://acme.example/careers/42"),
        ("https://acme.example/jobs?gh_jid=42&utm_campaign=y", "https://acme.example/jobs?gh_jid=42"),
        ("https://www.linkedin.com/jobs/view/123/?refId=abc&trackingId=def", "https://linkedin.com/jobs/view/123"),
    ],
)
def test_same_url(a: str, b: str) -> None:
    assert normalize_url(a) == normalize_url(b)


@pytest.mark.parametrize(
    ("a", "b"),
    [
        ("https://acme.example/jobs?gh_jid=42", "https://acme.example/jobs?gh_jid=43"),
        ("https://boards.greenhouse.io/embed/job_app?for=initech&token=1", "https://boards.greenhouse.io/embed/job_app?for=initech&token=2"),
        ("https://acme.example/careers/42", "https://acme.example/careers/43"),
    ],
)
def test_different_urls(a: str, b: str) -> None:
    assert normalize_url(a) != normalize_url(b)


def test_finds_earlier_applications_by_company_and_role() -> None:
    records = [
        record("Initech LLC", "Sr. Backend Developer", id="a"),
        record("Initech", "Office Manager", id="b"),
        record("Globex", "Backend Developer", id="c"),
    ]
    found = find_earlier(records, company="initech", role="Senior Backend Developer", url=None)
    assert [(m.record.id, m.reason) for m in found] == [("a", "company_role")]


def test_finds_earlier_applications_by_link() -> None:
    records = [record("Someone Else", "Other", id="a", job_url="https://jobs.lever.co/globex/5ac2")]
    found = find_earlier(records, company=None, role=None, url="https://jobs.lever.co/globex/5ac2/apply?lever-source=x")
    assert [(m.record.id, m.reason) for m in found] == [("a", "url")]


def test_a_link_match_is_reported_once_and_first() -> None:
    records = [
        record("Globex", "Data Analyst", id="older", date="2026-10-01"),
        record("Globex", "Data Analyst", id="same-link", job_url="https://jobs.lever.co/globex/5ac2"),
    ]
    found = find_earlier(records, company="Globex", role="Data Analyst", url="https://jobs.lever.co/globex/5ac2")
    assert [(m.record.id, m.reason) for m in found] == [("same-link", "url"), ("older", "company_role")]


def test_needs_both_company_and_role_without_a_link() -> None:
    records = [record("Initech", "Backend Developer")]
    assert find_earlier(records, company="Initech", role=None, url=None) == []
    assert find_earlier(records, company=None, role="Backend Developer", url=None) == []
    assert find_earlier(records, company="  ", role="  ", url="  ") == []
