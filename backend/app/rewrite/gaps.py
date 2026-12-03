"""Fill the posting's missing key terms from related experience already on the resume.

Opt-in. Sent: the posting's missing terms, the bullets on the tailored page
(with the technologies each claims), the projects' tech lists and the skill
categories. Not sent: the posting text, contact details or anything else.

For each missing term the AI says whether the resume backs it up, citing the
bullets, projects or skill categories that do, and proposes a skill line and
small bullet tweaks. Nothing is trusted as-is: terms that weren't missing,
cited ids that aren't on the page and unknown categories are dropped, and each
tweak is fact-checked with only that one term allowed on top of the bullet's
claims. Unsupported terms still carry a suggested skill category, where the
user may list the term on their own word. Nothing is saved; the user confirms
each proposal.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any

from app.lexicon import Lexicon
from app.models.resume import Bullet, TechClaim
from app.profile.markup import markup_to_plain
from app.profile.variants import WordingError, normalize_wording
from app.rewrite.provider import Rewriter, RewriterError
from app.tailor.factcheck import Violation, check_wording
from app.tailor.plan import TailorResult, TermMatch
from app.tailor.skill_edits import normalize_skill

__all__ = [
    "GAPS_TOOL",
    "BulletTweak",
    "SkillAddition",
    "TermFill",
    "fill_missing_terms",
    "gaps_system_prompt",
    "gaps_user_prompt",
    "review_fills",
]

MAX_TWEAKS_PER_TERM = 2
_EXTRA_CHARS = 40  # room to work a term into a bullet

GAPS_TOOL: dict[str, Any] = {
    "name": "submit_term_fills",
    "description": "Say, for each missing term, whether the resume backs it up, and how to add it.",
    "input_schema": {
        "type": "object",
        "properties": {
            "terms": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "term": {"type": "string", "description": "The missing term, exactly as given."},
                        "supported": {"type": "boolean"},
                        "reason": {"type": "string", "description": "One honest sentence linking the term to the evidence, or saying why there is none."},
                        "evidence": {"type": "array", "items": {"type": "string"}, "description": "Ids of the bullets, projects or skill categories that back the term."},
                        "skill_category": {"type": ["string", "null"], "description": "Id of the skill category to list the term under."},
                        "skill_item": {"type": ["string", "null"], "description": "How to list it, e.g. 'TDD (Test-Driven Development)'."},
                        "bullets": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "properties": {"id": {"type": "string"}, "text": {"type": "string"}},
                                "required": ["id", "text"],
                            },
                            "description": "At most two cited bullets, each minimally changed to name the term.",
                        },
                    },
                    "required": ["term", "supported", "reason"],
                },
            }
        },
        "required": ["terms"],
    },
}


@dataclass(frozen=True)
class SkillAddition:
    category_id: str
    category_label: str
    item: str


@dataclass(frozen=True)
class BulletTweak:
    bullet_id: str
    original: str
    text: str
    ok: bool  # names the term, differs from the original and passes fact-check with only the term added
    violations: tuple[Violation, ...] = ()
    error: str | None = None


@dataclass(frozen=True)
class TermFill:
    term: str
    required: bool
    supported: bool
    reason: str
    evidence: tuple[str, ...] = ()
    skill: SkillAddition | None = None
    bullets: tuple[BulletTweak, ...] = ()


def gaps_system_prompt() -> str:
    return f"""You help a candidate show a job's missing key terms on their resume, using only experience the resume already shows. You never invent experience.

For each missing term:
1. supported is true when the resume shows related experience: the same skill under another name, a more specific or more general form of it, or work that commonly goes with it (e.g. unit tests run in CI for TDD; LLM work plus measuring results for LLM evaluation). The candidate confirms every proposal, so propose any plausible link. A different tool or technology that merely sits next to the term is not support (Docker is not Kubernetes, AWS is not Azure); then supported is false.
2. evidence lists the ids of the bullets, projects or skill categories that back it. No evidence means not supported.
3. reason is one honest sentence linking the term to that evidence, so the candidate can judge whether it is true of them. When the term claims more than the evidence shows, say what it adds (e.g. "TDD means writing the tests first; tick it only if you did").
4. skill_category is the id of the skill category the term fits best; skill_item is how to list it there, adding the long form in parentheses when the term is an abbreviation (e.g. "TDD (Test-Driven Development)").
5. bullets: up to {MAX_TWEAKS_PER_TERM} of the cited bullets, each changed as little as possible to name the term: relabel what the bullet already describes with the term (e.g. "Jest tests" -> "Jest tests (TDD)", "measured Recall@5" -> "measured Recall@5 in an LLM evaluation"), keeping everything else word for word. Never add an activity the bullet doesn't describe (no "deployed on X" if it doesn't say it was deployed); if no bullet describes the term's work, return no bullets. Do not add any other technology, number, outcome or responsibility, and do not claim more ownership. Same length give or take {_EXTRA_CHARS} characters, past tense, plain text (you may keep **bold**).

Answer every missing term once, through the {GAPS_TOOL["name"]} tool."""


def _page_bullets(result: TailorResult) -> dict[str, tuple[str, Bullet]]:
    """Bullet id -> (its entry's title, the bullet as shown)."""
    resume = result.resume
    entries = [(e.title, e.bullets) for e in resume.experience] + [(p.name, p.bullets) for p in resume.projects]
    return {b.id: (title, b) for title, bullets in entries for b in bullets}


def gaps_user_prompt(result: TailorResult, lexicon: Lexicon) -> str:
    resume = result.resume
    payload = {
        "missing_terms": [
            {"term": m.term, "also_written_as": list(lexicon.aliases(m.term)), "required": m.required}
            for m in result.report.missing
        ],
        "bullets": [
            {
                "id": bullet_id,
                "entry": title,
                "text": bullet.variants[0].text,
                "technologies": list(dict.fromkeys(v for c in bullet.claims if isinstance(c, TechClaim) for v in c.values)),
            }
            for bullet_id, (title, bullet) in _page_bullets(result).items()
        ],
        "projects": [{"id": p.id, "name": p.name, "tech": list(p.tech)} for p in resume.projects],
        "skills": [{"id": c.id, "label": c.label, "items": list(c.items)} for c in resume.skills],
    }
    return json.dumps(payload, indent=2, ensure_ascii=False)


def _bad_response() -> RewriterError:
    return RewriterError("the AI service returned an unexpected response")


def _answers(data: Any) -> list[dict[str, Any]]:
    terms = data.get("terms") if isinstance(data, dict) else None
    if not isinstance(terms, list) or not all(isinstance(t, dict) and isinstance(t.get("term"), str) for t in terms):
        raise _bad_response()
    return terms


def _strings(value: Any) -> list[str]:
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def _label_words(label: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", label.lower()))


def _skill(term: str, answer: dict[str, Any], result: TailorResult, lexicon: Lexicon) -> SkillAddition | None:
    """Where to list ``term``: the AI's category when it exists, else one named for the term's area."""
    categories = {c.id: c for c in result.resume.skills}
    category = categories.get(answer.get("skill_category"))  # type: ignore[arg-type]
    if category is None:
        tags = lexicon.tags(term)
        category = next(
            (c for c in result.resume.skills if any(w in tags or w.removesuffix("s") in tags for w in _label_words(c.label))),
            None,
        )
    if category is None:
        return None
    item = term
    raw = answer.get("skill_item")
    if isinstance(raw, str):
        try:
            candidate = normalize_skill(raw)
        except ValueError:
            candidate = None
        if candidate and term in lexicon.find(markup_to_plain(candidate)):
            item = candidate
    return SkillAddition(category.id, category.label, item)


def _tweak(term: str, bullet: Bullet, raw: str, lexicon: Lexicon) -> BulletTweak:
    original = bullet.variants[0].text
    try:
        text = normalize_wording(raw)
    except WordingError as exc:
        return BulletTweak(bullet.id, original, " ".join(raw.split()), ok=False, error=str(exc))
    if text == original:
        return BulletTweak(bullet.id, original, text, ok=False, error="the AI kept the wording as it was")
    if term not in lexicon.find(markup_to_plain(text)):
        return BulletTweak(bullet.id, original, text, ok=False, error=f"the new wording doesn't mention {term}")
    violations = check_wording(bullet, text, lexicon, extra_tech={term})
    return BulletTweak(bullet.id, original, text, ok=not violations, violations=violations)


def _fill(missing: TermMatch, answer: dict[str, Any] | None, result: TailorResult, lexicon: Lexicon) -> TermFill:
    if answer is None:
        return TermFill(
            missing.term, missing.required, False, "The AI gave no answer for this term.", skill=_skill(missing.term, {}, result, lexicon)
        )
    reason = " ".join(str(answer.get("reason") or "").split())[:400]
    bullets = _page_bullets(result)
    known = {*bullets, *(p.id for p in result.resume.projects), *(c.id for c in result.resume.skills)}
    evidence = tuple(dict.fromkeys(i for i in _strings(answer.get("evidence")) if i in known))
    if answer.get("supported") is not True or not evidence:
        # Where the user would list it if it is true of them anyway, e.g. from a course.
        skill = _skill(missing.term, answer, result, lexicon)
        return TermFill(missing.term, missing.required, False, reason or "No related experience on the resume.", skill=skill)
    tweaks: list[BulletTweak] = []
    raw_bullets = answer.get("bullets")
    for item in raw_bullets if isinstance(raw_bullets, list) else []:
        if not (isinstance(item, dict) and isinstance(item.get("id"), str) and isinstance(item.get("text"), str)):
            continue
        bullet_id = item["id"]
        if bullet_id not in evidence or bullet_id not in bullets or any(t.bullet_id == bullet_id for t in tweaks):
            continue
        tweaks.append(_tweak(missing.term, bullets[bullet_id][1], item["text"], lexicon))
        if len(tweaks) == MAX_TWEAKS_PER_TERM:
            break
    return TermFill(
        missing.term, missing.required, True, reason, evidence, _skill(missing.term, answer, result, lexicon), tuple(tweaks)
    )


def review_fills(data: Any, result: TailorResult, lexicon: Lexicon) -> tuple[TermFill, ...]:
    """The AI's answer, checked: one fill per missing term, in the report's order."""
    by_term: dict[str, dict[str, Any]] = {}
    for answer in _answers(data):
        canonical = lexicon.canonical(answer["term"])
        if canonical is not None:
            by_term.setdefault(canonical, answer)
    return tuple(_fill(m, by_term.get(m.term), result, lexicon) for m in result.report.missing)


def fill_missing_terms(result: TailorResult, rewriter: Rewriter, lexicon: Lexicon) -> tuple[TermFill, ...]:
    """Ask ``rewriter`` how to show each of the page's missing terms; empty when nothing is missing."""
    if not result.report.missing:
        return ()
    answer = rewriter.structured(gaps_system_prompt(), gaps_user_prompt(result, lexicon), GAPS_TOOL)
    return review_fills(answer, result, lexicon)
