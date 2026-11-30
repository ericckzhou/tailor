import pytest

from app.profile.markup import MarkupError, markup_to_plain, markup_to_tex, tex_to_markup


@pytest.mark.parametrize(
    ("tex", "markup"),
    [
        (r"Reduced load times by \textbf{20\%} on AWS.", "Reduced load times by **20%** on AWS."),
        (r"C\#/ASP.NET services", "C#/ASP.NET services"),
        (r"document Q\&A", "document Q&A"),
        (r"cost \$5 and a\_b", "cost $5 and a_b"),
        (r"Hybrid -- Toronto, ON", "Hybrid – Toronto, ON"),
        (r"before --- after", "before — after"),
        (r"\textbf{7,000+} downloads", "**7,000+** downloads"),
    ],
)
def test_tex_markup_round_trip(tex: str, markup: str) -> None:
    assert tex_to_markup(tex) == markup
    assert markup_to_tex(markup) == tex


def test_unknown_command_is_rejected_not_dropped() -> None:
    with pytest.raises(MarkupError, match="emph"):
        tex_to_markup(r"some \emph{styled} text")


def test_unbalanced_bold_is_rejected() -> None:
    with pytest.raises(MarkupError):
        markup_to_tex("an **unclosed bold")


def test_nested_group_inside_bold_is_rejected() -> None:
    with pytest.raises(MarkupError):
        tex_to_markup(r"\textbf{a \textbf{b}}")


def test_all_special_characters_are_escaped() -> None:
    assert markup_to_tex("a\\b ~ ^ { }") == (
        r"a\textbackslash{}b \textasciitilde{} \textasciicircum{} \{ \}"
    )


def test_plain_text_strips_bold_only() -> None:
    assert markup_to_plain("Cut **35%** of C# time – fast") == "Cut 35% of C# time – fast"
