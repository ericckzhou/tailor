from helpers.pdf import make_pdf

from app.verify.pdf_compare import compare_pdfs, pdf_facts


def test_facts_extract_text_links_and_pages() -> None:
    facts = pdf_facts(make_pdf(["Hello world", "Second line"], link="https://example.com"))
    assert facts.page_count == 1
    assert "Hello world" in facts.text[0]
    assert [uri for uri, _ in facts.links] == ["https://example.com"]
    assert facts.page_sizes == ((612.0, 792.0),)


def test_identical_pdfs_compare_equal() -> None:
    a = make_pdf(["Same text"], link="https://example.com")
    b = make_pdf(["Same text"], link="https://example.com")
    result = compare_pdfs(a, b)
    assert result.ok
    assert result.text_equal and result.links_equal and result.fonts_equal
    assert result.visual.max_diff_ratio == 0.0


def test_text_change_fails_text_and_visual() -> None:
    result = compare_pdfs(make_pdf(["Reduced by 20%"]), make_pdf(["Reduced by 25%"]))
    assert not result.ok
    assert not result.text_equal
    assert result.visual.max_diff_ratio > 0


def test_link_change_fails_links_only() -> None:
    result = compare_pdfs(
        make_pdf(["Same"], link="https://example.com/a"),
        make_pdf(["Same"], link="https://example.com/b"),
    )
    assert not result.ok
    assert not result.links_equal
    assert result.text_equal
    assert result.visual.max_diff_ratio == 0.0


def test_page_count_change_fails() -> None:
    result = compare_pdfs(make_pdf(["x"]), make_pdf(["x"], pages=2))
    assert not result.ok
    assert not result.page_count_equal


def test_result_serializes_to_dict() -> None:
    result = compare_pdfs(make_pdf(["x"]), make_pdf(["y"]))
    data = result.to_dict()
    assert data["ok"] is False
    assert "text_diff" in data
