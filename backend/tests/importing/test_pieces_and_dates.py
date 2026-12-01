import pytest

from app.importing.dates import read_date_range
from app.importing.pieces import blank_comments, split_pieces, visible_text
from app.models.resume import DateRange


def test_comments_are_blanked_but_offsets_kept() -> None:
    tex = "a % note\nb \\% c"
    masked = blank_comments(tex)
    assert len(masked) == len(tex)
    assert masked == "a       \nb \\% c"


def test_lines_group_while_braces_are_open() -> None:
    tex = "\\begin{document}\n\\resumeItem{Built a tool\n  used daily}\n\\section{Skills}\n\\end{document}"
    pieces = split_pieces(tex)
    assert [tex[p.start : p.end] for p in pieces] == [
        "\\begin{document}",
        "\\resumeItem{Built a tool\n  used daily}",
        "\\section{Skills}",
        "\\end{document}",
    ]
    assert [p.kind for p in pieces] == ["formatting", "content", "content", "formatting"]
    assert pieces[1].visible == "Built a tool used daily"


def test_preamble_setup_is_formatting_but_contact_details_are_content() -> None:
    tex = (
        "\\documentclass{moderncv}\n\\usepackage[scale=0.75]{geometry}\n"
        "\\newcommand{\\x}[1]{\n  \\textbf{#1}\n}\n\\setlength{\\parindent}{0pt}\n"
        "\\name{Jo}{Doe}\n\\email{jo@example.org}\n\\begin{document}\n\\end{document}\n"
    )
    kinds = {tex[p.start : p.end].split("{")[0]: p.kind for p in split_pieces(tex)}
    assert kinds["\\documentclass"] == kinds["\\usepackage[scale=0.75]"] == "formatting"
    assert kinds["\\newcommand"] == kinds["\\setlength"] == "formatting"
    assert kinds["\\name"] == kinds["\\email"] == "content"


def test_unknown_preamble_lines_count_as_content() -> None:
    (piece,) = split_pieces("\\position{Data Engineer}\n")
    assert piece.kind == "content"


@pytest.mark.parametrize(
    ("tex", "visible"),
    [
        ("\\textbf{35\\%} faster \\& cheaper", "35% faster & cheaper"),
        ("Sep 2018 -- May 2022", "Sep 2018 – May 2022"),
        ("A $|$ B", "A B"),
        ("+1~(555)", "+1 (555)"),
        ("\\vspace{-4pt}\\small Name", "Name"),
        ("\\begin{itemize}[leftmargin=0.15in]", ""),
        ("\\begin{tabular*}{0.97\\textwidth}{l@{\\extracolsep{\\fill}}r}", ""),
        ("\\textcolor{red}{Shown}", "Shown"),
        ("ﬁle", "file"),  # NFKC
    ],
)
def test_visible_text(tex: str, visible: str) -> None:
    assert visible_text(tex) == visible


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Sep 2018 – May 2022", DateRange(start="2018-09", end="2022-05")),
        ("September 2018 - Present", DateRange(start="2018-09", end="present")),
        ("Mar. 2019 - Present", DateRange(start="2019-03", end="present")),
        ("October 2019 to Current", DateRange(start="2019-10", end="present")),
        ("09/2018 – 05/2022", DateRange(start="2018-09", end="2022-05")),
    ],
)
def test_unambiguous_dates_are_read(text: str, expected: DateRange) -> None:
    assert read_date_range(text) == expected


@pytest.mark.parametrize(
    "text", ["2018 – 2022", "Summer 2023", "Expected May 2026", "May 2022", "13/2018 – 05/2022", "May 2022 – Jan 2020"]
)
def test_ambiguous_dates_are_not_guessed(text: str) -> None:
    assert read_date_range(text) is None
