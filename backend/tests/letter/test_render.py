from datetime import date

import pytest

from app.export.naming import letter_filename, letter_title
from app.latex.importer import import_resume
from app.letter.model import CoverLetter, LetterParagraph
from app.letter.render import letter_document
from app.models.resume import Resume


@pytest.fixture(scope="module")
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


LETTER = CoverLetter(
    greeting="Dear Initech team,",
    paragraphs=(
        LetterParagraph(text="I'd like to join Initech & help with 100% of the R&D_work {now}."),
        LetterParagraph(text='Second paragraph, the "make it fast" part.'),
    ),
)


def test_names() -> None:
    assert letter_filename("Nguyễn Văn A") == "Nguyen-Van-A-Cover-Letter.pdf"
    assert letter_filename("   ") == "Cover-Letter.pdf"
    assert letter_title("Alex  Example") == "Alex Example – Cover Letter"


def test_letter_uses_the_resume_header_and_escapes_text(resume: Resume) -> None:
    doc = letter_document(resume.header, LETTER, company="Initech", on=date(2026, 12, 1))
    assert doc.filename == "Alex-Example-Cover-Letter-Initech.pdf" and doc.title == "Alex Example – Cover Letter"
    tex = doc.tex
    assert "\\scshape Alex Example" in tex and "mailto:alex@example.com" in tex  # same header as the resume
    assert "pdftitle={Alex Example – Cover Letter}" in tex
    assert "December 1, 2026" in tex and "Initech" in tex and "Dear Initech team," in tex
    assert "Initech \\& help with 100\\% of the R\\&D\\_work \\{now\\}." in tex
    assert "the ``make it fast'' part." in tex
    assert tex.index("I'd like") < tex.index("Second paragraph") < tex.index("Sincerely,") < tex.rindex("Alex Example")
    assert tex.rstrip().endswith("\\end{document}")


@pytest.mark.requires_tex
def test_letter_compiles_to_one_page(resume: Resume) -> None:
    from app.export.pages import page_count
    from app.latex.compile import compile_tex

    doc = letter_document(resume.header, LETTER, company="Initech", on=date(2026, 12, 1))
    assert page_count(compile_tex(doc.tex)) == 1
