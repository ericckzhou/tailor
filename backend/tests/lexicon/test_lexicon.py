from app.lexicon import default_lexicon


def test_longest_match_wins_and_parts_are_not_double_counted() -> None:
    found = default_lexicon().find("Built C#/ASP.NET services and GitHub Actions CI")
    assert "C#" in found
    assert "ASP.NET" in found
    assert "GitHub Actions" in found
    assert "C" not in found
    assert ".NET" not in found
    assert "Git" not in found


def test_aliases_map_to_canonical_terms() -> None:
    lex = default_lexicon()
    assert lex.find("local LLMs and REST endpoints") == ("LLM", "REST")
    assert lex.canonical("REST APIs") == "REST"
    assert lex.canonical("postgres") == "PostgreSQL"


def test_case_insensitive_concepts() -> None:
    assert default_lexicon().find("adding hybrid retrieval and vector embeddings") == (
        "Hybrid Retrieval",
        "Embeddings",
    )


def test_case_sensitive_ambiguous_words() -> None:
    lex = default_lexicon()
    assert lex.find("teams react to go-live issues") == ()
    assert lex.find("Built with React and Go") == ("React", "Go")


def test_boundaries_do_not_match_inside_words() -> None:
    assert default_lexicon().find("JavaScript and Javadoc") == ("JavaScript",)


def test_find_is_deterministic_and_ordered_by_position() -> None:
    lex = default_lexicon()
    text = "Docker then Python then Docker again"
    assert lex.find(text) == ("Docker", "Python")
    assert lex.find(text) == lex.find(text)


def test_unknown_term_has_no_canonical() -> None:
    assert default_lexicon().canonical("NotARealFramework") is None


def test_tags_are_available() -> None:
    assert "frontend" in default_lexicon().tags("React")
