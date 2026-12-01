from datetime import date

import pytest

from app.lexicon import default_lexicon
from app.latex.importer import import_resume
from app.models.resume import Approval, Resume, TechClaim, Variant, text_sha256
from app.tailor.plan import TailorOptions, tailor

FRONTEND = """\
Frontend Engineer
Requirements
- React and TypeScript
- Testing with Jest
Nice to have
- Express.js
"""

BACKEND = """\
Requirements
- PostgreSQL, FastAPI, AWS
- Docker
"""


@pytest.fixture(scope="module")
def resume(sample_tex: str) -> Resume:
    return import_resume(sample_tex, approved_at="2026-11-30")


def run(resume: Resume, posting: str, **options):
    return tailor(resume, posting, default_lexicon(), TailorOptions(**options))


def bullet_ids(resume: Resume) -> list[str]:
    return [b.id for e in (*resume.experience, *resume.projects) for b in e.bullets]


def test_experience_order_is_never_changed(resume: Resume) -> None:
    result = run(resume, FRONTEND)
    assert [e.id for e in result.resume.experience] == [e.id for e in resume.experience]


def test_bullets_reordered_by_relevance_within_entry(resume: Resume) -> None:
    result = run(resume, "Requirements\n- C# and ASP.NET\n")
    acme = result.resume.experience[0]
    assert [b.id for b in acme.bullets] == ["b.acme-analytics.2", "b.acme-analytics.1"]


def test_ties_keep_original_order(resume: Resume) -> None:
    result = run(resume, "We value kindness.")
    assert bullet_ids(result.resume) == bullet_ids(resume)
    assert result.resume.skills == resume.skills


def test_projects_reordered_by_relevance(resume: Resume) -> None:
    result = run(resume, FRONTEND)
    assert [p.id for p in result.resume.projects] == ["proj.trail-planner", "proj.notebook"]


def test_max_projects_drops_least_relevant(resume: Resume) -> None:
    result = run(resume, FRONTEND, max_projects=1)
    assert [p.id for p in result.resume.projects] == ["proj.trail-planner"]
    assert "proj.notebook" in result.report.dropped_entries


def test_max_experience_keeps_most_relevant_in_date_order(resume: Resume) -> None:
    jobs = [e.id for e in resume.experience]
    assert len(jobs) >= 2
    everything = run(resume, BACKEND, max_experience=len(jobs))
    assert [e.id for e in everything.resume.experience] == jobs
    one = run(resume, "Requirements\n- C# and ASP.NET\n", max_experience=1)
    assert [e.id for e in one.resume.experience] == ["exp.acme-analytics"]
    assert set(jobs[1:]) <= set(one.report.dropped_entries)


def test_max_bullets_per_entry(resume: Resume) -> None:
    result = run(resume, BACKEND, max_bullets_per_entry=1)
    assert [b.id for b in result.resume.experience[0].bullets] == ["b.acme-analytics.1"]
    assert "b.acme-analytics.2" in result.report.dropped_bullets


def test_matched_skills_move_to_front(resume: Resume) -> None:
    result = run(resume, BACKEND)
    by_id = {s.id: s.items for s in result.resume.skills}
    assert by_id["skill.tools-cloud"][:2] in (("AWS", "Docker"), ("Docker", "AWS"))
    assert by_id["skill.frameworks-apis"][0] == "FastAPI"
    assert sorted(by_id["skill.tools-cloud"]) == sorted(("Docker", "Git", "Jest", "AWS"))


def test_report_covers_matched_and_missing(resume: Resume) -> None:
    result = run(resume, "Requirements\n- React, Kubernetes\n")
    report = result.report
    assert [m.term for m in report.matched] == ["React"]
    assert set(report.matched[0].evidence) >= {"b.widget-co.1", "b.trail-planner.1", "skill.frameworks-apis"}
    assert [m.term for m in report.missing] == ["Kubernetes"]
    assert 0 < report.coverage < 1


def test_retired_bullets_never_return(resume: Resume) -> None:
    exp = resume.experience[0]
    retired = exp.bullets[1].model_copy(update={"retired": True})
    changed = resume.model_copy(
        update={"experience": (exp.model_copy(update={"bullets": (exp.bullets[0], retired)}), *resume.experience[1:])}
    )
    result = run(changed, "Requirements\n- C# and ASP.NET\n")
    assert "b.acme-analytics.2" not in bullet_ids(result.resume)


def _with_variant(resume: Resume, text: str, approved: bool) -> Resume:
    exp = resume.experience[1]
    bullet = exp.bullets[0]
    approval = Approval(at="2026-11-30", by="user", sha256=text_sha256(text)) if approved else None
    variant = Variant(id="v2", text=text, approval=approval)
    # The user also recorded TypeScript as a fact of this bullet.
    claims = tuple(
        c.model_copy(update={"values": (*c.values, "TypeScript")}) if isinstance(c, TechClaim) else c
        for c in bullet.claims
    )
    bullet = bullet.model_copy(update={"variants": (*bullet.variants, variant), "claims": claims})
    exp = exp.model_copy(update={"bullets": (bullet,)})
    return resume.model_copy(update={"experience": (resume.experience[0], exp)})


def test_better_matching_approved_variant_is_chosen(resume: Resume) -> None:
    text = "Added React and TypeScript components with Jest tests, raising coverage to **80%**."
    result = run(_with_variant(resume, text, approved=True), FRONTEND)
    assert result.resume.experience[1].bullets[0].variants[0].text == text


def test_unapproved_variant_is_never_chosen(resume: Resume) -> None:
    text = "Added React and TypeScript components with Jest tests, raising coverage to **80%**."
    result = run(_with_variant(resume, text, approved=False), FRONTEND)
    assert result.resume.experience[1].bullets[0].variants[0].text != text


def test_approved_variant_failing_fact_check_is_skipped(resume: Resume) -> None:
    text = "Led React and TypeScript work with Jest tests, raising coverage to **95%**."
    result = run(_with_variant(resume, text, approved=True), FRONTEND)
    assert result.resume.experience[1].bullets[0].variants[0].text != text
    assert any(f.bullet_id == "b.widget-co.1" for f in result.report.rejected_variants)


SECOND = "Added React and TypeScript components with Jest tests, raising coverage to **80%**."


def test_chosen_wording_is_used_even_when_the_original_matches_as_well(resume: Resume) -> None:
    changed = _with_variant(resume, SECOND, approved=True)
    plain = run(changed, "We value kindness.")
    assert plain.resume.experience[1].bullets[0].variants[0].id != "v2"
    chosen = tailor(changed, "We value kindness.", default_lexicon(), wordings={"b.widget-co.1": "v2"})
    first = chosen.resume.experience[1].bullets[0]
    assert (first.variants[0].id, first.variants[0].text) == ("v2", SECOND)
    assert chosen.report.reworded_bullets == ()


def test_chosen_original_wording_beats_a_better_match(resume: Resume) -> None:
    changed = _with_variant(resume, SECOND, approved=True)
    original = changed.experience[1].bullets[0].variants[0].id
    result = tailor(changed, FRONTEND, default_lexicon(), wordings={"b.widget-co.1": original})
    assert result.resume.experience[1].bullets[0].variants[0].id == original


@pytest.mark.parametrize("approved, variant_id", [(False, "v2"), (True, "v9")])
def test_unapproved_or_unknown_choice_is_ignored(resume: Resume, approved: bool, variant_id: str) -> None:
    changed = _with_variant(resume, SECOND, approved=approved)
    result = tailor(changed, "We value kindness.", default_lexicon(), wordings={"b.widget-co.1": variant_id})
    assert result.resume.experience[1].bullets[0].variants[0].id != variant_id


def test_chosen_wording_failing_fact_check_is_not_used(resume: Resume) -> None:
    text = "Led React and TypeScript work with Jest tests, raising coverage to **95%**."
    result = tailor(
        _with_variant(resume, text, approved=True), "We value kindness.", default_lexicon(),
        wordings={"b.widget-co.1": "v2"},
    )  # fmt: skip
    assert result.resume.experience[1].bullets[0].variants[0].text != text
    assert any(r.bullet_id == "b.widget-co.1" and r.variant_id == "v2" for r in result.report.rejected_variants)


def test_rewording_still_beats_a_chosen_wording(resume: Resume) -> None:
    changed = _with_variant(resume, SECOND, approved=True)
    edit = "Added React components with Jest tests, raising coverage to **80%**."
    result = tailor(
        changed, "We value kindness.", default_lexicon(),
        rewordings={"b.widget-co.1": edit}, wordings={"b.widget-co.1": "v2"},
    )  # fmt: skip
    assert result.resume.experience[1].bullets[0].variants[0].text == edit


def _preferring(resume: Resume, variant_id: str) -> Resume:
    exp = resume.experience[1]
    bullet = exp.bullets[0].model_copy(update={"preferred": variant_id})
    exp = exp.model_copy(update={"bullets": (bullet, *exp.bullets[1:])})
    return resume.model_copy(update={"experience": (resume.experience[0], exp)})


def test_default_wording_is_used_without_a_choice_for_this_resume(resume: Resume) -> None:
    changed = _preferring(_with_variant(resume, SECOND, approved=True), "v2")
    result = run(changed, "We value kindness.")
    assert result.resume.experience[1].bullets[0].variants[0].id == "v2"


def test_default_original_wording_beats_a_better_match(resume: Resume) -> None:
    changed = _with_variant(resume, SECOND, approved=True)
    original = changed.experience[1].bullets[0].variants[0].id
    result = run(_preferring(changed, original), FRONTEND)
    assert result.resume.experience[1].bullets[0].variants[0].id == original


def test_choice_for_this_resume_beats_the_default(resume: Resume) -> None:
    changed = _with_variant(resume, SECOND, approved=True)
    original = changed.experience[1].bullets[0].variants[0].id
    result = tailor(_preferring(changed, "v2"), "We value kindness.", default_lexicon(), wordings={"b.widget-co.1": original})
    assert result.resume.experience[1].bullets[0].variants[0].id == original


def test_default_wording_failing_fact_check_falls_back_to_best_match(resume: Resume) -> None:
    text = "Led React and TypeScript work with Jest tests, raising coverage to **95%**."
    result = run(_preferring(_with_variant(resume, text, approved=True), "v2"), "We value kindness.")
    assert result.resume.experience[1].bullets[0].variants[0].text != text


def test_tailored_resume_is_valid_and_input_untouched(resume: Resume) -> None:
    before = resume.model_dump()
    result = run(resume, BACKEND, max_projects=1, max_bullets_per_entry=1)
    Resume.model_validate(result.resume.model_dump())
    assert resume.model_dump() == before


def test_options_validation() -> None:
    with pytest.raises(ValueError):
        TailorOptions(max_bullets_per_entry=0)
    with pytest.raises(ValueError):
        TailorOptions(max_projects=-1)
    assert TailorOptions(max_projects=0).max_projects == 0


AI_A1 = "Built a **FastAPI** service on AWS that cached PostgreSQL queries, cutting report time by 35%."


def test_rewordings_replace_text_only_when_they_pass_fact_check(resume: Resume) -> None:
    rewordings = {
        "b.acme-analytics.1": AI_A1,
        "b.acme-analytics.2": "Led a Kubernetes migration for 40 analysts.",
        "b.not-a-bullet": "ignored",
    }
    result = tailor(resume, "Requirements: FastAPI", default_lexicon(), rewordings=rewordings)
    texts = {b.id: b.variants[0].text for b in result.resume.all_bullets()}
    assert texts["b.acme-analytics.1"] == AI_A1
    assert texts["b.acme-analytics.2"].startswith("Built a C#/ASP.NET")
    assert result.report.reworded_bullets == ("b.acme-analytics.1",)
    rejected = {r.bullet_id: r.variant_id for r in result.report.rejected_variants}
    assert rejected == {"b.acme-analytics.2": "ai"}


def test_rewordings_count_toward_relevance_and_dropped_ones_are_not_reported(resume: Resume) -> None:
    # A reworded bullet the limits leave out is not reported as reworded.
    rewordings = {"b.acme-analytics.1": "Cut report time by 35% with a cache on AWS."}
    result = tailor(
        resume, "Requirements: AWS", default_lexicon(), TailorOptions(max_bullets_per_entry=1), rewordings=rewordings
    )
    acme = result.resume.experience[0]
    assert [b.id for b in acme.bullets] == ["b.acme-analytics.1"]
    assert result.report.reworded_bullets == ("b.acme-analytics.1",)
    dropped = tailor(
        resume, "Requirements: C#", default_lexicon(), TailorOptions(max_bullets_per_entry=1), rewordings=rewordings
    )
    assert dropped.report.reworded_bullets == ()


def test_skill_edits_replace_items_as_given_and_count_toward_coverage(resume: Resume) -> None:
    posting = "Requirements\n- Kubernetes\n- Docker\n"
    plain = tailor(resume, posting, default_lexicon())
    edits = {"skill.tools-cloud": ("Git", "Kubernetes", "Docker"), "skill.unknown": ("Rust",)}
    result = tailor(resume, posting, default_lexicon(), skills=edits)
    by_id = {s.id: s.items for s in result.resume.skills}
    assert by_id["skill.tools-cloud"] == ("Git", "Kubernetes", "Docker")  # kept in the user's order
    assert by_id["skill.languages"] == ("Python", "TypeScript", "C#", "SQL")
    assert result.report.edited_skills == ("skill.tools-cloud",)
    assert plain.report.edited_skills == ()
    assert result.report.coverage > plain.report.coverage


def test_skill_edit_with_no_items_leaves_the_category_out(resume: Resume) -> None:
    result = tailor(resume, "We value kindness.", default_lexicon(), skills={"skill.databases": ()})
    assert [s.id for s in result.resume.skills] == ["skill.languages", "skill.frameworks-apis", "skill.tools-cloud"]
    assert result.report.edited_skills == ("skill.databases",)


GAPS = "Requirements\n- TDD\n- Kubernetes"
TDD_EDIT = "Added React components and Jest tests (TDD) for the billing dashboard, raising coverage to 80%."


def test_added_terms_let_a_rewording_name_a_missing_posting_term(resume: Resume) -> None:
    lexicon = default_lexicon()
    rejected = tailor(resume, GAPS, lexicon, rewordings={"b.widget-co.1": TDD_EDIT})
    assert rejected.report.reworded_bullets == ()
    allowed = tailor(resume, GAPS, lexicon, rewordings={"b.widget-co.1": TDD_EDIT}, terms={"b.widget-co.1": ["tdd"]})
    assert allowed.report.reworded_bullets == ("b.widget-co.1",)
    assert "TDD" in [m.term for m in allowed.report.matched]


def test_added_terms_must_be_posting_terms_and_apply_only_to_their_bullet(resume: Resume) -> None:
    lexicon = default_lexicon()
    k8s = "Added React components and Jest tests on Kubernetes for the billing dashboard, raising coverage to 80%."
    not_in_posting = tailor(resume, "Requirements\n- TDD", lexicon, rewordings={"b.widget-co.1": k8s},
                            terms={"b.widget-co.1": ["Kubernetes"]})  # fmt: skip
    assert not_in_posting.report.reworded_bullets == ()
    other_bullet = tailor(resume, GAPS, lexicon, rewordings={"b.widget-co.1": TDD_EDIT}, terms={"b.acme-analytics.1": ["TDD"]})
    assert other_bullet.report.reworded_bullets == ()


TODAY = date(2026, 12, 1)  # acme-analytics: Jun 2022 - present = 55 months; widget-co: May - Aug 2021 = 4


def years_report(resume: Resume, posting: str):
    return tailor(resume, posting, default_lexicon(), TailorOptions(), today=TODAY).report.years


def test_general_years_count_every_job_on_the_page(resume: Resume) -> None:
    (match,) = years_report(resume, "Requirements\n- 5+ years of software experience\n")
    assert match.term is None
    assert match.shown == pytest.approx(round(59 / 12, 1))
    assert set(match.evidence) == {"exp.acme-analytics", "exp.widget-co"}


def test_years_with_a_technology_count_only_jobs_that_show_it(resume: Resume) -> None:
    (match,) = years_report(resume, "Requirements\n- 3+ years with React\n")
    assert (match.term, match.shown, match.evidence) == ("React", 0.3, ("exp.widget-co",))


def test_years_with_a_technology_no_job_shows_are_zero(resume: Resume) -> None:
    (match,) = years_report(resume, "Requirements\n- 2+ years with Kubernetes\n")
    assert (match.shown, match.evidence) == (0.0, ())


def test_years_short_of_what_is_asked_lower_the_score(resume: Resume) -> None:
    base = "Requirements\n- React\n"
    plain = run(resume, base).report.coverage
    short = tailor(resume, base + "- 10+ years of experience\n", default_lexicon(), today=TODAY).report.coverage
    assert short < plain
