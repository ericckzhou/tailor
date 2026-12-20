from app.importing.check import check_draft
from app.importing.draft import Draft
from app.models.resume import DateRange

TODAY = "2026-12-01"


def _decisions(result) -> tuple[frozenset[str], frozenset[str]]:
    excluded = frozenset(s.id for s in result.segments if s.status == "leftover")
    accepted = frozenset(f.id for f in result.flags if f.acceptable)
    return excluded, accepted


def _edit(draft: Draft, path: list, value) -> Draft:
    """A copy of ``draft`` with the value at ``path`` replaced."""
    data = draft.model_dump(mode="json")
    target = data
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value
    return Draft.model_validate(data)


def test_moderncv_needs_decisions_before_it_is_ready(moderncv) -> None:
    tex, draft = moderncv
    result = check_draft(tex, draft, approved_at=TODAY)
    assert not result.ready
    leftovers = [s.text for s in result.segments if s.status == "leftover"]
    assert leftovers == ["Software Engineer", "12 Example St", "[mobile]"]
    assert sorted(f.kind for f in result.flags) == ["formatting", "used_twice"]
    assert {f.path for f in result.flags} == {"header.name", "header.links.0.url"}


def test_moderncv_is_ready_once_everything_is_decided(moderncv) -> None:
    tex, draft = moderncv
    excluded, accepted = _decisions(check_draft(tex, draft, approved_at=TODAY))
    result = check_draft(tex, draft, approved_at=TODAY, excluded=excluded, accepted=accepted)
    assert result.errors == ()
    assert result.ready
    assert all(s.status != "leftover" for s in result.segments)
    assert {s.status for s in result.segments if s.id} == {"excluded"}

    resume = result.resume
    assert resume is not None
    assert resume.header.name == "Jordan Rivera"
    assert resume.header.phone == "+1 (555) 010 0123"
    assert resume.header.links[0].url == "jordanrivera.dev"
    assert resume.section_order == ("education", "experience", "custom:sec.volunteering", "skills")
    (edu,) = resume.education
    assert (edu.school, edu.degree, edu.details) == ("Lakeside University", "B.Sc. Computer Science", ("GPA 3.8/4.0",))
    assert edu.dates == DateRange(start="2016-09", end="2020-04")
    assert edu.dates_text == "Sep 2016 – Apr 2020"
    (job,) = resume.experience
    texts = [b.variants[0].text for b in job.bullets]
    assert texts == [
        "Migrated 40 services to Kubernetes, cutting deploy time by 60%",
        "Built a Go CLI used by every team for local environments",  # multi-line bullet, matched across whitespace
    ]
    assert all(b.variants[0].is_approved and b.variants[0].approval.by == "user" for b in job.bullets)
    assert any(c.kind == "metric" and c.value == "60%" for c in job.bullets[0].claims)
    (volunteering,) = resume.custom
    entry = volunteering.entries[0]
    assert entry.lines == ("Mentor at Code Club & local hackathons",)
    assert (entry.dates, entry.dates_text) == (None, "2019")  # a bare year is kept only as written
    assert resume.skills[0].items == ("Go", "Python", "TypeScript")


def test_segments_cover_the_source_in_order(moderncv) -> None:
    tex, draft = moderncv
    segments = check_draft(tex, draft, approved_at=TODAY).segments
    assert segments[0].start == 0 and segments[-1].end == len(tex)
    assert all(a.end == b.start for a, b in zip(segments, segments[1:]))


def test_accepting_lapses_when_the_value_changes(moderncv) -> None:
    tex, draft = moderncv
    excluded, accepted = _decisions(check_draft(tex, draft, approved_at=TODAY))
    edited = _edit(draft, ["header", "name"], {"tex": "Jordan}{Rivera}", "src": ["p5"]})
    result = check_draft(tex, edited, approved_at=TODAY, excluded=excluded, accepted=accepted)
    assert not result.ready
    assert any(e.startswith("accepted flag no longer applies") for e in result.errors)
    assert any("accept it to continue" in e for e in result.errors)


def test_a_quote_not_in_its_cited_piece_is_flagged(moderncv) -> None:
    tex, draft = moderncv
    edited = _edit(draft, ["header", "email"], {"tex": "jordan@example.org", "src": ["p8"]})
    flag = next(f for f in check_draft(tex, edited, approved_at=TODAY).flags if f.path == "header.email")
    assert flag.kind == "not_found" and not flag.acceptable
    assert "it appears in p9" in flag.message


def test_invented_text_is_never_ready(moderncv) -> None:
    tex, draft = moderncv
    excluded, accepted = _decisions(check_draft(tex, draft, approved_at=TODAY))
    edited = _edit(draft, ["sections", 1, "entries", 0, "lines", 0], {"tex": "Led 400 services", "src": ["p16"]})
    result = check_draft(tex, edited, approved_at=TODAY, excluded=excluded, accepted=accepted)
    assert not result.ready
    assert any(f.kind == "not_found" for f in result.flags)
    # The bullet the invented one replaced is now leftover content again.
    assert any(s.status == "leftover" and s.text.startswith("Migrated 40 services") for s in result.segments)


def test_missing_required_values_block(awesome) -> None:
    tex, draft = awesome
    result = check_draft(tex, draft, approved_at=TODAY)
    missing = [f for f in result.flags if f.kind == "missing"]
    assert [f.path for f in missing] == ["header.links.0.url"]
    excluded, accepted = _decisions(result)
    assert not check_draft(tex, draft, approved_at=TODAY, excluded=excluded, accepted=accepted).ready


def test_awesome_cv_without_the_unlinked_handle(awesome) -> None:
    tex, draft = awesome
    draft = _edit(draft, ["header", "links"], [])
    first = check_draft(tex, draft, approved_at=TODAY)
    assert [s.text for s in first.segments if s.status == "leftover"] == ["Data Engineer", "samokafor"]
    excluded, accepted = _decisions(first)
    result = check_draft(tex, draft, approved_at=TODAY, excluded=excluded, accepted=accepted)
    assert result.ready, result.errors
    job = result.resume.experience[0]
    assert job.dates == DateRange(start="2019-03", end="present")
    assert job.bullets[0].variants[0].text == "Designed a streaming pipeline handling **2M** events per day."
    assert result.resume.custom[0].title == "Honors & Awards"


def test_fields_a_kind_has_no_place_for_block(moderncv) -> None:
    tex, draft = moderncv
    edited = _edit(draft, ["sections", 1, "entries", 0, "url"], {"tex": "Remote", "src": ["p16"]})
    flags = check_draft(tex, edited, approved_at=TODAY).flags
    assert any(f.kind == "unsupported" and f.path.endswith(".url") for f in flags)


def test_a_second_built_in_section_blocks(moderncv) -> None:
    tex, draft = moderncv
    data = draft.model_dump(mode="json")
    data["sections"][2]["kind"] = "experience"
    flags = check_draft(tex, Draft.model_validate(data), approved_at=TODAY).flags
    assert any(f.kind == "unsupported" and f.path == "sections.2" for f in flags)


def test_stale_exclusions_are_errors(moderncv) -> None:
    tex, draft = moderncv
    result = check_draft(tex, draft, approved_at=TODAY, excluded=frozenset({"left:0-5"}))
    assert any(e.startswith("excluded text no longer applies") for e in result.errors)
