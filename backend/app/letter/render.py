"""Render a cover letter to LaTeX in the resume's style: same preamble, same header.

Every piece of text passes through ``markup_to_tex``, so letter text can never
inject LaTeX commands.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date

from app.export.naming import letter_filename, letter_title
from app.latex.render import PdfMetadata, document_preamble, render_header
from app.letter.model import CoverLetter
from app.models.resume import Header
from app.profile.markup import markup_to_tex

__all__ = ["LetterDocument", "letter_document"]

_MONTHS = (
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
)  # fmt: skip


@dataclass(frozen=True)
class LetterDocument:
    tex: str
    filename: str
    title: str


_OPENING_QUOTE = re.compile(r'(^|[\s(\[])"')


def tex(text: str) -> str:
    """Plain text as LaTeX; ``**`` has no meaning in a letter, so it is dropped.

    Straight double quotes become LaTeX's curly ones (a bare ``"`` prints as a closing quote).
    """
    out = markup_to_tex(text.replace("**", ""))
    return _OPENING_QUOTE.sub(lambda m: m.group(1) + "``", out).replace('"', "''")


def _long_date(on: date) -> str:
    return f"{_MONTHS[on.month - 1]} {on.day}, {on.year}"


def letter_document(header: Header, letter: CoverLetter, *, company: str, on: date) -> LetterDocument:
    """LaTeX for ``letter`` signed by ``header``'s name, addressed to ``company``, dated ``on``."""
    name = " ".join(header.name.split())
    title = letter_title(name)
    body = "\n\n".join(f"{tex(p.text)}\\par\\vspace{{8pt}}" for p in letter.paragraphs)
    chunks = [
        document_preamble(PdfMetadata(title=title, author=name)),
        "\n",
        render_header(header),
        "\n%----------LETTER----------\n",
        "\\setlength{\\parindent}{0pt}\n",
        "\\vspace{18pt}\n",
        f"{_long_date(on)}\\par\\vspace{{12pt}}\n",
        f"{tex(' '.join(company.split()))}\\par\\vspace{{18pt}}\n",
        f"{tex(letter.greeting)}\\par\\vspace{{10pt}}\n\n",
        body,
        "\n\n\\vspace{4pt}\n",
        f"{tex(letter.closing)}\\par\\vspace{{24pt}}\n",
        f"{tex(name)}\\par\n",
        "\n\\end{document}\n",
    ]
    return LetterDocument(tex="".join(chunks), filename=letter_filename(name, company), title=title)
