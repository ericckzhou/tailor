import pytest
from pydantic import ValidationError

from app.latex.importer import import_resume
from app.letter.check import check_letter, letter_ok
from app.letter.model import CoverLetter, LetterParagraph
from app.lexicon import default_lexicon
from app.models.resume import Resume

ACME = "b.acme-analytics.1"  # Cut report generation time by 35% ... PostgreSQL, FastAPI, AWS
NOTE2 = "b.notebook.2"  # Improved Recall@5 by +18% using a reranker; packaged with Docker.


@pytest.fixture(scope="module")
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


def letter(*paragraphs: tuple[str, tuple[str, ...]]) -> CoverLetter:
    return CoverLetter(paragraphs=tuple(LetterParagraph(text=t, evidence=e) for t, e in paragraphs))


def checks(resume: Resume, *paragraphs: tuple[str, tuple[str, ...]], **kwargs):
    return check_letter(letter(*paragraphs), resume, default_lexicon(), **kwargs)


def test_cited_numbers_and_tech_pass(resume: Resume) -> None:
    [check] = checks(resume, ("At Acme Analytics I cut report generation time by 35% with PostgreSQL caching.", (ACME,)))
    assert check.ok and check.violations == () and check.unknown_evidence == ()


def test_numbers_must_come_from_cited_bullets(resume: Resume) -> None:
    [check] = checks(resume, ("I cut report generation time by 50%.", (ACME,)))
    assert not check.ok
    assert [(v.kind, v.value) for v in check.violations] == [("metric", "50%")]
    [uncited] = checks(resume, ("I cut report generation time by 35%.", ()))
    assert [v.value for v in uncited.violations] == ["35%"]


def test_years_and_numbers_in_the_company_or_role_are_fine(resume: Resume) -> None:
    [check] = checks(resume, ("Since 2022 I have wanted to join 37signals as a Level 2 engineer.", ()), company="37signals", role="Engineer Level 2")
    assert check.ok, check.violations


def test_tech_must_be_cited_or_listed_in_skills(resume: Resume) -> None:
    # MongoDB is in the skills list, so naming it is backed even without a citation.
    [listed] = checks(resume, ("I am comfortable with MongoDB.", ()))
    assert listed.ok
    [missing] = checks(resume, ("I have run services on Kubernetes.", (ACME,)))
    assert [(v.kind, v.value) for v in missing.violations] == [("tech", "Kubernetes")]


def test_cited_project_brings_its_tech(resume: Resume) -> None:
    [check] = checks(resume, ("My Notebook project uses SQLite and Docker.", ("proj.notebook",)))
    assert check.ok, check.violations


def test_confirmed_terms_and_skill_edits_widen_what_is_backed(resume: Resume) -> None:
    text = ("I improved Recall@5 by +18% with an LLM evaluation harness.", (NOTE2,))
    [plain] = checks(resume, text)
    assert [v.value for v in plain.violations] == ["LLM", "LLM Evaluation"]
    [confirmed] = checks(resume, text, terms={NOTE2: ["LLM Evaluation"]})
    assert confirmed.ok
    [skilled] = checks(resume, ("I practise TDD.", ()), skills={"skill.tools-cloud": ["Jest", "TDD"]})
    assert skilled.ok


def test_ownership_may_not_exceed_the_cited_work(resume: Resume) -> None:
    [check] = checks(resume, ("At Acme Analytics I led the reporting work and cut generation time by 35%.", (ACME,)))
    assert [(v.kind, v.value) for v in check.violations] == [("scope", "led")]


def test_unknown_citations_are_reported(resume: Resume) -> None:
    [check] = checks(resume, ("I like building tools.", ("b.nope.1", "edu.example-university")))
    assert check.unknown_evidence == ("b.nope.1",) and not check.ok


def test_letter_ok_needs_every_paragraph(resume: Resume) -> None:
    good = ("I like building tools.", ())
    bad = ("I cut costs by 90%.", ())
    assert letter_ok(checks(resume, good, good))
    assert not letter_ok(checks(resume, good, bad))


def test_paragraph_text_is_normalized() -> None:
    p = LetterParagraph(text="  I built **things**\n   for people.  ")
    assert p.text == "I built things for people."
    with pytest.raises(ValidationError):
        LetterParagraph(text="   ")
    with pytest.raises(ValidationError):
        CoverLetter(paragraphs=())
    with pytest.raises(ValidationError):
        CoverLetter(greeting="Dear\nTeam,", paragraphs=(p,))
    assert CoverLetter(paragraphs=(p,)).greeting == "Dear Hiring Manager,"
