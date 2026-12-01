"""Turn an approved draft into a ``Resume``, flagging what can't be carried over as is.

Values are converted with the profile's strict markup converter. LaTeX it
can't hold falls back to the plain text the source shows, with a flag the
user must accept. Nothing is filled in: a required value that is missing is a
flag, and so is a value the section kind has no place for.
"""

from __future__ import annotations

import re
from collections.abc import Callable

from pydantic import ValidationError

from app.importing.dates import read_date_range
from app.importing.draft import Draft, DraftEntry, DraftSection, Quote
from app.importing.pieces import visible_text
from app.importing.report import Flag, flag_id
from app.latex.claims import derive_claims
from app.latex.ids import Ids, slug
from app.lexicon import Lexicon
from app.models.resume import (
    Approval,
    Bullet,
    CustomEntry,
    CustomSection,
    Education,
    Experience,
    Header,
    Link,
    Project,
    Resume,
    SectionTitles,
    SkillCategory,
    Variant,
    custom_ref,
    text_sha256,
)
from app.profile.markup import MarkupError, markup_to_plain, tex_to_markup

__all__ = ["build_resume"]

_WS_RE = re.compile(r"\s+")
# Characters that mean something in LaTeX but which the markup converter would keep literally.
_UNSAFE_RE = re.compile(r"(?<!\\)[$&^#]")
_TILDE_RE = re.compile(r"(?<!\\)~")
_URL_UNESCAPES = (("\\%", "%"), ("\\#", "#"), ("\\&", "&"), ("\\_", "_"), ("\\~", "~"))

# The entry fields each kind uses; see app.importing.draft for what they mean.
_FIELDS: dict[str, frozenset[str]] = {
    "education": frozenset({"title", "organization", "location", "dates", "lines"}),
    "experience": frozenset({"title", "organization", "location", "dates", "lines"}),
    "projects": frozenset({"title", "url", "dates", "items", "lines"}),
    "skills": frozenset({"title", "items"}),
    "custom": frozenset({"title", "organization", "location", "dates", "lines"}),
}
_BUILT_IN = ("education", "experience", "projects", "skills")


def _to_markup(tex: str) -> str:
    collapsed = _TILDE_RE.sub(" ", _WS_RE.sub(" ", tex).strip())
    unsafe = _UNSAFE_RE.search(collapsed)
    if unsafe:
        raise MarkupError(f"unsupported character {unsafe.group(0)!r}")
    return tex_to_markup(collapsed)


class _Builder:
    def __init__(self, approved_at: str, lexicon: Lexicon) -> None:
        self._approved_at = approved_at
        self._lexicon = lexicon
        self._owners = Ids()  # entries that own bullets share one pool, so bullet IDs never collide
        self._other = Ids()
        self.flags: list[Flag] = []

    def _flag(self, kind: str, path: str, message: str, tex: str | None = None) -> None:
        self.flags.append(Flag(flag_id(kind, path, tex), kind, path, message))  # type: ignore[arg-type]

    # -- values -------------------------------------------------------------
    def text(self, path: str, quote: Quote | None, what: str, *, required: bool = False) -> str | None:
        if quote is None:
            if required:
                self._flag("missing", path, f"{what} is required")
            return None
        try:
            text = _to_markup(quote.tex)
        except MarkupError as exc:
            text = visible_text(quote.tex)
            if text:
                self._flag("formatting", path, f"formatting not supported ({exc}); kept as plain text: {text!r}", quote.tex)
        if not text:
            self._flag("missing", path, f"{what} is empty")
            return None
        return text

    def url(self, path: str, quote: Quote | None, what: str, *, required: bool = False) -> str | None:
        if quote is None:
            if required:
                self._flag("missing", path, f"{what} is required")
            return None
        url = quote.tex.strip()
        for escaped, plain in _URL_UNESCAPES:
            url = url.replace(escaped, plain)
        if not url or any(ch.isspace() or ch in "{}\\" for ch in url):
            self._flag("invalid", path, f"unsupported link target {quote.tex!r}", quote.tex)
            return None
        return url

    def dates(self, path: str, quote: Quote | None) -> dict:
        text = self.text(path, quote, "dates")
        if text is None:
            return {}
        return {"dates": read_date_range(markup_to_plain(text)), "dates_text": text}

    def lines(self, path: str, quotes: tuple[Quote, ...], what: str) -> tuple[str, ...]:
        texts = (self.text(f"{path}.{i}", q, what) for i, q in enumerate(quotes))
        return tuple(t for t in texts if t is not None)

    def bullets(self, path: str, quotes: tuple[Quote, ...], owner: str) -> tuple[Bullet, ...]:
        out: list[Bullet] = []
        for text in self.lines(path, quotes, "bullet"):
            bullet_id = f"b.{owner}.{len(out) + 1}"
            approval = Approval(at=self._approved_at, by="user", sha256=text_sha256(text))
            out.append(
                Bullet(
                    id=bullet_id,
                    claims=derive_claims(bullet_id, markup_to_plain(text), self._lexicon),
                    variants=(Variant(id="v1", text=text, approval=approval),),
                )
            )
        return tuple(out)

    # -- header -------------------------------------------------------------
    def header(self, draft: Draft) -> Header | None:
        h = draft.header
        name = self.text("header.name", h.name, "name", required=True)
        email = self.text("header.email", h.email, "email", required=True)
        if email is not None:
            email = re.sub(r"^mailto:", "", markup_to_plain(email), flags=re.IGNORECASE).strip() or None
        links: list[Link] = []
        for i, link in enumerate(h.links):
            label = self.text(f"header.links.{i}.label", link.label, "link label", required=True)
            url = self.url(f"header.links.{i}.url", link.url, "link target", required=True)
            if label and url:
                links.append(Link(label=label, url=url))
        phone = self.text("header.phone", h.phone, "phone")
        location = self.text("header.location", h.location, "location")
        if name is None or email is None:
            return None
        return Header(name=name, location=location, email=email, phone=phone, links=tuple(links))

    # -- entries ------------------------------------------------------------
    def _unsupported(self, path: str, kind: str, entry: DraftEntry) -> None:
        allowed = _FIELDS[kind]
        for name in ("title", "organization", "location", "dates", "url", "items", "lines"):
            value = getattr(entry, name)
            if name not in allowed and value:
                message = f"{kind} entries have no place for {name!r}; move it or make the section custom"
                self._flag("unsupported", f"{path}.{name}", message)

    def education(self, p: str, e: DraftEntry) -> Education | None:
        school = self.text(f"{p}.organization", e.organization, "school", required=True)
        degree = self.text(f"{p}.title", e.title, "degree", required=True)
        rest = dict(location=self.text(f"{p}.location", e.location, "location"), **self.dates(f"{p}.dates", e.dates))
        details = self.lines(f"{p}.lines", e.lines, "detail")
        if school is None or degree is None:
            return None
        entry_id = self._other.unique(f"edu.{slug(markup_to_plain(school))}")
        return Education(id=entry_id, school=school, degree=degree, details=details, **rest)

    def experience(self, p: str, e: DraftEntry) -> Experience | None:
        title = self.text(f"{p}.title", e.title, "job title", required=True)
        company = self.text(f"{p}.organization", e.organization, "company", required=True)
        rest = dict(location=self.text(f"{p}.location", e.location, "location"), **self.dates(f"{p}.dates", e.dates))
        owner = self._owners.unique(slug(markup_to_plain(company or title or "entry")))
        bullets = self.bullets(f"{p}.lines", e.lines, owner)
        if title is None or company is None:
            return None
        return Experience(id=f"exp.{owner}", title=title, company=company, bullets=bullets, **rest)

    def projects(self, p: str, e: DraftEntry) -> Project | None:
        name = self.text(f"{p}.title", e.title, "project name", required=True)
        url = self.url(f"{p}.url", e.url, "project link")
        tech = self.lines(f"{p}.items", e.items, "technology")
        dates = self.dates(f"{p}.dates", e.dates)
        owner = self._owners.unique(slug(markup_to_plain(name or "project")))
        bullets = self.bullets(f"{p}.lines", e.lines, owner)
        if name is None:
            return None
        return Project(id=f"proj.{owner}", name=name, url=url, tech=tech, bullets=bullets, **dates)

    def skills(self, p: str, e: DraftEntry) -> SkillCategory | None:
        label = self.text(f"{p}.title", e.title, "skill category", required=True)
        items = self.lines(f"{p}.items", e.items, "skill")
        if not items:
            self._flag("missing", f"{p}.items", "a skill category needs at least one skill")
        if label is None or not items:
            return None
        return SkillCategory(id=self._other.unique(f"skill.{slug(markup_to_plain(label))}"), label=label, items=items)

    def custom(self, p: str, e: DraftEntry) -> CustomEntry | None:
        heading = self.text(f"{p}.title", e.title, "heading")
        rest = dict(
            subheading=self.text(f"{p}.organization", e.organization, "subheading"),
            location=self.text(f"{p}.location", e.location, "location"),
            **self.dates(f"{p}.dates", e.dates),
        )
        lines = self.lines(f"{p}.lines", e.lines, "line")
        if heading is None and not lines:
            self._flag("missing", f"{p}.title", "a custom entry needs a heading or at least one line")
            return None
        base = markup_to_plain(heading or lines[0])
        return CustomEntry(id=self._other.unique(f"item.{slug(base)}"), heading=heading, lines=lines, **rest)

    def section(self, s: int, section: DraftSection) -> list:
        build: Callable[[str, DraftEntry], object | None] = getattr(self, section.kind)
        out = []
        for e, entry in enumerate(section.entries):
            path = f"sections.{s}.entries.{e}"
            self._unsupported(path, section.kind, entry)
            built = build(path, entry)
            if built is not None:
                out.append(built)
        return out


def build_resume(draft: Draft, *, approved_at: str, lexicon: Lexicon) -> tuple[Resume | None, tuple[Flag, ...]]:
    """The resume the draft describes (None if it can't be built) and every flag raised on the way."""
    b = _Builder(approved_at, lexicon)
    header = b.header(draft)
    titles: dict[str, str] = {}
    content: dict[str, list] = {}
    custom: list[CustomSection] = []
    order: list[str] = []
    for s, section in enumerate(draft.sections):
        path = f"sections.{s}"
        title = b.text(f"{path}.title", section.title, "section title", required=True)
        entries = b.section(s, section)
        if section.kind in _BUILT_IN:
            if section.kind in content:
                b._flag("unsupported", path, f"a second {section.kind} section; make one of them custom")
                continue
            content[section.kind] = entries
            if title is not None:
                titles[section.kind] = title
            order.append(section.kind)
        elif title is not None:
            section_id = b._other.unique(f"sec.{slug(markup_to_plain(title))}")
            custom.append(CustomSection(id=section_id, title=title, entries=tuple(entries)))
            order.append(custom_ref(section_id))
    if header is None:
        return None, tuple(b.flags)
    try:
        resume = Resume(
            header=header,
            sections=SectionTitles(**titles),
            section_order=tuple(order),
            custom=tuple(custom),
            **{kind: tuple(entries) for kind, entries in content.items()},
        )
    except ValidationError as exc:
        b._flag("invalid", "draft", f"the draft does not make a valid profile: {exc.errors()[0]['msg']}")
        return None, tuple(b.flags)
    return resume, tuple(b.flags)
