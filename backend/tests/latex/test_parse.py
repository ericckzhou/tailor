import pytest

from app.latex.normalize import normalize_tex
from app.latex.parse import TexParseError, read_group, read_groups, strip_comments


def test_read_group_handles_nesting_and_whitespace() -> None:
    content, end = read_group("  \n {a {b} c}rest", 0)
    assert content == "a {b} c"
    assert "  \n {a {b} c}rest"[end:] == "rest"


def test_read_group_ignores_escaped_braces() -> None:
    content, _ = read_group(r"{a \} b \{ c}", 0)
    assert content == r"a \} b \{ c"


def test_read_groups_reads_several() -> None:
    groups, _ = read_groups("{one}{two}\n  {three}", 0, 3)
    assert groups == ("one", "two", "three")


def test_read_group_requires_open_brace() -> None:
    with pytest.raises(TexParseError):
        read_group("x{a}", 0)


def test_read_group_unterminated() -> None:
    with pytest.raises(TexParseError):
        read_group("{a {b}", 0)


def test_strip_comments_keeps_escaped_percent() -> None:
    assert strip_comments("20\\% done % a comment\nnext") == "20\\% done \nnext"


def test_normalize_removes_only_comments_and_whitespace_runs() -> None:
    a = "%header\n\\item{A  b}\n\n   \\item{c} % trailing\n"
    b = "\\item{A b} \\item{c}"
    assert normalize_tex(a) == normalize_tex(b) == "\\item{A b} \\item{c}"


def test_normalize_is_sensitive_to_real_changes() -> None:
    assert normalize_tex("\\item{A b}") != normalize_tex("\\item{Ab}")
