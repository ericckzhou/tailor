"""Import a resume written in the Jake's-template LaTeX layout.

The importer understands exactly the structures this template produces and
fails loudly on anything else, naming what it could not handle. Content is
never dropped: an unknown section, command or date format stops the import.
"""

from __future__ import annotations

import re
import unicodedata

from pydantic import ValidationError

from app.latex.claims import derive_claims
from app.latex.cursor import Cursor
from app.latex.parse import TexParseError, find_commands, strip_comments
from app.lexicon import Lexicon, default_lexicon
from app.models.resume import (
    Approval,
    Bullet,
    DateRange,
    Education,
    Experience,
    Header,
    Link,
    Project,
    Resume,
    SectionKey,
    SectionTitles,
    SkillCategory,
    Variant,
    text_sha256,
)
from app.profile.markup import MarkupError, markup_to_plain, tex_to_markup

__all__ = ["TexImportError", "import_resume", "SECTION_ALIASES"]


class TexImportError(ValueError):
    """The LaTeX source could not be imported without losing or guessing content."""


SECTION_ALIASES: dict[str, SectionKey] = {
    "education": "education",
    "experience": "experience",
    "work experience": "experience",
    "professional experience": "experience",
    "projects": "projects",
    "personal projects": "projects",
    "technical skills": "skills",
    "skills": "skills",
}

_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_DATE_RE = re.compile(r"^(\w{3}) (\d{4}) -- (?:(\w{3}) (\d{4})|(Present))$")
_WS_RE = re.compile(r"\s+")
_HEADER_NAME_RE = re.compile(r"^\s*\\Huge\s*\\scshape\s+(.+?)\s*$", re.DOTALL)
_HREF_RE = re.compile(r"^\\href\{([^{}]+)\}\{\\underline\{(.+)\}\}$", re.DOTALL)
_URL_UNESCAPES = (("\\%", "%"), ("\\#", "#"), ("\\&", "&"), ("\\_", "_"))
_PIPE = "$|$"


def _collapse(text: str) -> str:
    return _WS_RE.sub(" ", text).strip()


def _markup(tex: str, where: str) -> str:
    try:
        return tex_to_markup(_collapse(tex))
    except MarkupError as exc:
        raise TexImportError(f"{where}: {exc}") from exc


def _url(tex: str, where: str) -> str:
    url = tex.strip()
    for escaped, plain in _URL_UNESCAPES:
        url = url.replace(escaped, plain)
    if not url or any(ch.isspace() or ch in "{}\\" for ch in url):
        raise TexImportError(f"{where}: unsupported link target {tex!r}")
    return url


def _dates(tex: str, where: str) -> DateRange:
    text = _collapse(tex)
    match = _DATE_RE.match(text)
    if not match or match.group(1) not in _MONTHS or (match.group(3) and match.group(3) not in _MONTHS):
        raise TexImportError(
            f"{where}: unsupported date range {text!r}; expected e.g. 'Sep 2018 -- May 2022' or 'Jan 2023 -- Present'"
        )
    start = f"{match.group(2)}-{_MONTHS.index(match.group(1)) + 1:02d}"
    end = "present" if match.group(5) else f"{match.group(4)}-{_MONTHS.index(match.group(3)) + 1:02d}"
    try:
        return DateRange(start=start, end=end)
    except ValidationError as exc:
        raise TexImportError(f"{where}: invalid date range {text!r}") from exc


def _slug(text: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-")
    return slug or "entry"


class _Ids:
    """Allocates readable, unique, deterministic IDs."""

    def __init__(self) -> None:
        self._used: set[str] = set()

    def unique(self, base: str) -> str:
        candidate, n = base, 2
        while candidate in self._used:
            candidate, n = f"{base}-{n}", n + 1
        self._used.add(candidate)
        return candidate


class _Importer:
    def __init__(self, approved_at: str, lexicon: Lexicon) -> None:
        self._approved_at = approved_at
        self._lexicon = lexicon
        self._slugs = _Ids()  # shared by every entry that owns bullets, so bullet IDs never collide
        self._other = _Ids()

    # -- bullets -----------------------------------------------------------
    def _bullet(self, bullet_id: str, tex: str) -> Bullet:
        text = _markup(tex, f"bullet {bullet_id}")
        if not text:
            raise TexImportError(f"bullet {bullet_id} is empty")
        approval = Approval(at=self._approved_at, by="import", sha256=text_sha256(text))
        return Bullet(
            id=bullet_id,
            claims=derive_claims(bullet_id, markup_to_plain(text), self._lexicon),
            variants=(Variant(id="v1", text=text, approval=approval),),
        )

    def _items(self, cur: Cursor, slug: str) -> tuple[Bullet, ...]:
        if not cur.accept(r"\resumeItemListStart"):
            return ()
        bullets: list[Bullet] = []
        while not cur.accept(r"\resumeItemListEnd"):
            cur.expect(r"\resumeItem")
            bullets.append(self._bullet(f"b.{slug}.{len(bullets) + 1}", cur.group()))
        return tuple(bullets)

    # -- sections ----------------------------------------------------------
    def education(self, cur: Cursor) -> tuple[Education, ...]:
        entries: list[Education] = []
        cur.expect(r"\resumeSubHeadingListStart")
        while not cur.accept(r"\resumeSubHeadingListEnd"):
            cur.expect(r"\resumeSubheading")
            school, location, degree, dates = cur.groups(4)
            cur.accept(r"\par\vspace{5pt}")
            if cur.at(r"\resumeItemListStart"):
                raise cur.error("bullets under an education entry are not supported")
            school_text = _markup(school, "education school")
            entries.append(
                Education(
                    id=self._other.unique(f"edu.{_slug(school_text)}"),
                    school=school_text,
                    location=_markup(location, "education location"),
                    degree=_markup(degree, "education degree"),
                    dates=_dates(dates, f"education {school_text!r}"),
                )
            )
        cur.expect_end()
        return tuple(entries)

    def experience(self, cur: Cursor) -> tuple[Experience, ...]:
        entries: list[Experience] = []
        cur.expect(r"\resumeSubHeadingListStart")
        while not cur.accept(r"\resumeSubHeadingListEnd"):
            cur.expect(r"\resumeSubheading")
            title, dates, company, location = cur.groups(4)
            company_text = _markup(company, "experience company")
            slug = self._slugs.unique(_slug(company_text))
            entries.append(
                Experience(
                    id=f"exp.{slug}",
                    title=_markup(title, "experience title"),
                    company=company_text,
                    location=_markup(location, "experience location"),
                    dates=_dates(dates, f"experience {company_text!r}"),
                    bullets=self._items(cur, slug),
                )
            )
        cur.expect_end()
        return tuple(entries)

    def _project_heading(self, tex: str) -> tuple[str, str | None, tuple[str, ...]]:
        cur = Cursor(tex, "project heading")
        cur.expect(r"\textbf")
        name_cur = Cursor(cur.group(), "project name")
        url: str | None = None
        if name_cur.accept(r"\underline"):
            link = Cursor(name_cur.group(), "project link")
            name_cur.expect_end()
            link.expect(r"\href")
            raw_url, name_tex = link.groups(2)
            link.expect_end()
            url = _url(raw_url, "project link")
        else:
            name_tex = name_cur.rest()
        tech: tuple[str, ...] = ()
        if cur.accept(_PIPE):
            cur.expect(r"\emph")
            tech = _split_list(cur.group(), "project technologies")
        cur.expect_end()
        return _markup(name_tex, "project name"), url, tech

    def projects(self, cur: Cursor) -> tuple[Project, ...]:
        entries: list[Project] = []
        cur.expect(r"\resumeSubHeadingListStart")
        while not cur.accept(r"\resumeSubHeadingListEnd"):
            cur.expect(r"\resumeProjectHeading")
            heading, dates = cur.groups(2)
            name, url, tech = self._project_heading(heading)
            slug = self._slugs.unique(_slug(name))
            entries.append(
                Project(
                    id=f"proj.{slug}",
                    name=name,
                    url=url,
                    tech=tech,
                    dates=_dates(dates, f"project {name!r}"),
                    bullets=self._items(cur, slug),
                )
            )
        cur.expect_end()
        return tuple(entries)

    def skills(self, cur: Cursor) -> tuple[SkillCategory, ...]:
        cur.expect(r"\begin{itemize}[leftmargin=0.15in, label={}]")
        cur.expect(r"\small")
        outer = Cursor(cur.group(), "skills")
        cur.expect(r"\end{itemize}")
        cur.expect_end()
        outer.expect(r"\item")
        inner = Cursor(outer.group(), "skills")
        outer.expect_end()
        categories: list[SkillCategory] = []
        while True:
            inner.expect(r"\textbf")
            label = _markup(inner.group(), "skill category label")
            items = inner.group().strip()
            if not items.startswith(":"):
                raise inner.error(f"skill category {label!r} must be written as {{: item, item}}")
            categories.append(
                SkillCategory(
                    id=self._other.unique(f"skill.{_slug(label)}"),
                    label=label,
                    items=_split_list(items[1:], f"skill category {label!r}"),
                )
            )
            if not inner.accept("\\\\"):
                break
        inner.expect_end()
        return tuple(categories)


def _split_list(tex: str, where: str) -> tuple[str, ...]:
    items = tuple(_markup(part, where) for part in tex.split(","))
    if not items or any(not item for item in items):
        raise TexImportError(f"{where}: empty item in list {tex!r}")
    return items


def _header(text: str) -> Header:
    cur = Cursor(text, "header")
    cur.expect(r"\begin{center}")
    cur.expect(r"\textbf")
    name_match = _HEADER_NAME_RE.match(cur.group())
    if not name_match:
        raise TexImportError(r"header: expected \textbf{\Huge \scshape Your Name}")
    cur.expect("\\\\")
    cur.expect(r"\vspace{1pt}")
    cur.expect(r"\small")
    parts = [p.strip() for p in cur.until(r"\end{center}").split(_PIPE)]
    cur.expect(r"\end{center}")
    cur.expect_end()

    location, rest = parts[0], parts[1:]
    phone = None
    if rest and not rest[0].startswith("\\href"):
        phone, rest = _markup(rest[0], "header phone"), rest[1:]
    if not rest:
        raise TexImportError("header: missing \\href{mailto:...} email link")
    email_match = _HREF_RE.match(rest[0])
    if not email_match or not email_match.group(1).startswith("mailto:"):
        raise TexImportError(
            f"header: expected the email link after location and phone, found {rest[0]!r}"
        )
    email = email_match.group(1).removeprefix("mailto:")
    if _collapse(email_match.group(2)) != email:
        raise TexImportError(f"header: email link text {email_match.group(2)!r} differs from {email!r}")
    links: list[Link] = []
    for part in rest[1:]:
        match = _HREF_RE.match(part)
        if not match:
            raise TexImportError(f"header: unsupported item {part!r}")
        links.append(Link(label=_markup(match.group(2), "header link"), url=_url(match.group(1), "header link")))
    return Header(
        name=_markup(name_match.group(1), "header name"),
        location=_markup(location, "header location"),
        email=email,
        phone=phone,
        links=tuple(links),
    )


def _document_body(tex: str) -> str:
    begin = r"\begin{document}"
    end = r"\end{document}"
    start = tex.find(begin)
    stop = tex.rfind(end)
    if start < 0 or stop < start:
        raise TexImportError(r"missing \begin{document} ... \end{document} block")
    return tex[start + len(begin) : stop]


def import_resume(tex: str, *, approved_at: str, lexicon: Lexicon | None = None) -> Resume:
    """Parse LaTeX source into a ``Resume``. Imported wordings count as approved."""
    try:
        return _import(tex, approved_at, lexicon or default_lexicon())
    except TexParseError as exc:
        raise TexImportError(str(exc)) from exc
    except ValidationError as exc:
        raise TexImportError(f"imported resume is invalid: {exc}") from exc


def _import(tex: str, approved_at: str, lexicon: Lexicon) -> Resume:
    body = _document_body(strip_comments(tex))
    starts = [pos - len(r"\section") for pos in find_commands(body, "section")]
    if not starts:
        raise TexImportError(r"no \section found in the document")
    header = _header(body[: starts[0]])
    importer = _Importer(approved_at, lexicon)

    titles: dict[str, str] = {}
    content: dict[str, tuple] = {}
    order: list[SectionKey] = []
    for start, stop in zip(starts, [*starts[1:], len(body)]):
        cur = Cursor(body[start:stop], "section")
        cur.expect(r"\section")
        title = _markup(cur.group(), "section title")
        key = SECTION_ALIASES.get(title.lower())
        if key is None:
            known = sorted({t.title() for t in SECTION_ALIASES})
            raise TexImportError(f"unsupported section {title!r}; supported sections: {', '.join(known)}")
        if key in titles:
            raise TexImportError(f"section {title!r} appears more than once")
        titles[key] = title
        order.append(key)
        section = Cursor(cur.rest(), f"section {title!r}")
        content[key] = getattr(importer, key)(section)

    return Resume(
        header=header,
        sections=SectionTitles(**titles),
        section_order=tuple(order),
        **content,
    )
