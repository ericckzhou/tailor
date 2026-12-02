from datetime import date

import pytest

from app.export.naming import application_dir_name, ascii_slug, letter_filename, pdf_filename, pdf_title


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("Alex Example", "Alex-Example-Resume.pdf"),
        ("  Alex   Example  ", "Alex-Example-Resume.pdf"),
        ("José Nguyễn", "Jose-Nguyen-Resume.pdf"),
        ("Đặng Thị Ánh", "Dang-Thi-Anh-Resume.pdf"),
        ("Mary-Jane O'Neil", "Mary-Jane-ONeil-Resume.pdf"),
        ("Søren Æbelø", "Soren-AEbelo-Resume.pdf"),
        ("王小明", "Resume.pdf"),
        ("../../etc/passwd", "etc-passwd-Resume.pdf"),
    ],
)
def test_pdf_filename(name: str, expected: str) -> None:
    assert pdf_filename(name) == expected


def test_pdf_title_keeps_unicode_and_uses_en_dash() -> None:
    assert pdf_title("José Nguyễn") == "José Nguyễn – Resume"
    assert pdf_title("  Alex   Example ") == "Alex Example – Resume"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Acme, Inc.", "acme-inc"),
        ("Software Engineer II", "software-engineer-ii"),
        ("C++ / Rust Dev", "c-rust-dev"),
        ("Société Générale", "societe-generale"),
        ("   ", ""),
        ("株式会社", ""),
    ],
)
def test_ascii_slug(text: str, expected: str) -> None:
    assert ascii_slug(text) == expected


def test_ascii_slug_is_length_capped_without_trailing_hyphen() -> None:
    slug = ascii_slug("word " * 40, max_length=20)
    assert len(slug) <= 20
    assert not slug.endswith("-")


def test_application_dir_name() -> None:
    name = application_dir_name(date(2026, 11, 30), "Acme, Inc.", "Software Engineer II")
    assert name == "2026-11-30_acme-inc_software-engineer-ii"


def test_application_dir_name_falls_back_when_slug_is_empty() -> None:
    assert application_dir_name(date(2026, 1, 2), "株式会社", "エンジニア") == "2026-01-02_company_role"


@pytest.mark.parametrize(
    ("company", "expected"),
    [
        ("Highspring", "Alex-Example-Resume-Highspring.pdf"),
        ("Garmin's Chandler", "Alex-Example-Resume-Garmins-Chandler.pdf"),
        ("Société Générale", "Alex-Example-Resume-Societe-Generale.pdf"),
        ("Acme, Inc.", "Alex-Example-Resume-Acme-Inc.pdf"),
        ("../../etc", "Alex-Example-Resume-etc.pdf"),
        ("株式会社", "Alex-Example-Resume.pdf"),
        ("   ", "Alex-Example-Resume.pdf"),
        (None, "Alex-Example-Resume.pdf"),
    ],
)
def test_pdf_filename_names_the_company(company: str | None, expected: str) -> None:
    assert pdf_filename("Alex Example", company=company) == expected


def test_company_in_filename_is_capped() -> None:
    name = pdf_filename("Alex Example", company="A" * 30 + " " + "B" * 30)
    assert name == "Alex-Example-Resume-" + "A" * 30 + "-" + "B" * 9 + ".pdf"


def test_letter_filename_names_the_company() -> None:
    assert letter_filename("Alex Example", company="Highspring") == "Alex-Example-Cover-Letter-Highspring.pdf"
    assert letter_filename("王小明", company="Highspring") == "Cover-Letter-Highspring.pdf"
