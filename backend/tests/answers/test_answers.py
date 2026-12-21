"""The answer bank: model, store and API."""

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.answers.model import FIELD_KEYS, AnswerBank, CustomAnswer, resume_defaults
from app.answers.store import ANSWERS_FILE, AnswerStore
from app.core.config import Settings
from app.latex.importer import import_resume
from app.main import create_app
from app.models.resume import Header, Link
from app.profile.store import ProfileStore

PORT = 8417
UI = {"X-Tailor-Client": "ui"}


@pytest.fixture
def client(home, sample_tex: str) -> TestClient:
    ProfileStore(home).save(import_resume(sample_tex, approved_at="2026-11-30"))
    app = create_app(Settings(home=home, port=PORT), compiler=None, rewriter=None)
    return TestClient(app, base_url=f"http://127.0.0.1:{PORT}")


# -- model -----------------------------------------------------------------------


def test_unknown_answer_keys_are_refused() -> None:
    with pytest.raises(ValidationError, match="unknown answers: shoe_size"):
        AnswerBank(answers={"shoe_size": "10"})


def test_blank_answers_count_as_unset() -> None:
    bank = AnswerBank(answers={"email": "  ", "phone": " 555 "})
    assert bank.answers == {"phone": "555"}


def test_control_characters_are_refused_but_newlines_kept() -> None:
    with pytest.raises(ValidationError):
        AnswerBank(answers={"email": "a\x00b"})
    custom = CustomAnswer(question="Why us?", answer="First line.\nSecond line.")
    assert custom.answer == "First line.\nSecond line."


def test_custom_questions_need_text() -> None:
    with pytest.raises(ValidationError):
        CustomAnswer(question="  ", answer="x")


def test_resume_header_fills_name_contact_place_and_links() -> None:
    header = Header(
        name="Alex Q Example",
        location="Springfield, ON, Canada",
        email="alex@example.com",
        phone="555",
        links=(
            Link(label="LinkedIn", url="https://linkedin.example/in/alex"),
            Link(label="GitHub", url="github.com/alex"),
            Link(label="alex.dev", url="alex.dev"),
            Link(label="Email", url="mailto:alex@example.com"),
        ),
    )
    assert resume_defaults(header) == {
        "email": "alex@example.com",
        "first_name": "Alex",
        "last_name": "Q Example",
        "phone": "555",
        "phone_type": "Mobile",
        "city": "Springfield",
        "region": "ON",
        "country": "Canada",
        "linkedin": "https://linkedin.example/in/alex",
        "github": "https://github.com/alex",
        "website": "https://alex.dev",
    }
    assert set(resume_defaults(header)) <= FIELD_KEYS


# -- store -----------------------------------------------------------------------


def test_store_round_trips_and_survives_a_bad_file(home) -> None:
    store = AnswerStore(home)
    assert store.load() == AnswerBank()
    bank = AnswerBank(answers={"needs_sponsorship": "No"}, custom=(CustomAnswer(question="Why?", answer="Because."),))
    store.save(bank)
    assert AnswerStore(home).load() == bank
    (home / ANSWERS_FILE).write_text("{oops", encoding="utf-8")
    assert AnswerStore(home).load() == AnswerBank()
    # The next save replaces the unreadable file; a copy of it is kept first.
    AnswerStore(home).change(lambda b: b)
    assert (home / f"{ANSWERS_FILE}.unreadable").read_text(encoding="utf-8") == "{oops"


# -- API -------------------------------------------------------------------------


def test_get_lists_fields_saved_answers_and_resume_defaults(client: TestClient) -> None:
    body = client.get("/api/answers").json()
    assert [f["key"] for f in body["fields"]][:2] == ["first_name", "last_name"]
    assert body["answers"] == {}
    assert body["custom"] == []
    assert body["from_resume"]["email"] == "alex@example.com"
    assert body["from_resume"]["linkedin"] == "https://linkedin.example/in/alex-example"


def test_put_replaces_the_bank(client: TestClient, home) -> None:
    sent = {"answers": {"work_authorization": "Yes"}, "custom": [{"question": "Why us?", "answer": "Mission."}]}
    body = client.put("/api/answers", json=sent, headers=UI).json()
    assert body["answers"] == {"work_authorization": "Yes"}
    assert body["custom"] == [{"question": "Why us?", "answer": "Mission."}]
    assert AnswerStore(home).load().answers == {"work_authorization": "Yes"}


def test_work_rights_are_kept_per_country(client: TestClient, home) -> None:
    rights = [
        {"country": "Canada", "authorized": "Yes", "sponsorship": "No"},
        {"country": " United States ", "authorized": "No", "sponsorship": "Yes"},
    ]
    body = client.put("/api/answers", json={"answers": {}, "custom": [], "work_rights": rights}, headers=UI).json()
    assert body["work_rights"][1] == {"country": "United States", "authorized": "No", "sponsorship": "Yes"}
    assert [r.country for r in AnswerStore(home).load().work_rights] == ["Canada", "United States"]


def test_old_banks_without_work_rights_still_load(client: TestClient) -> None:
    body = client.put("/api/answers", json={"answers": {}, "custom": []}, headers=UI).json()
    assert body["work_rights"] == []


@pytest.mark.parametrize(
    "rights",
    [
        [{"country": "Canada"}, {"country": "canada."}],
        [{"country": "Canada", "authorized": "Maybe"}],
        [{"country": "  "}],
    ],
)
def test_bad_work_rights_are_refused(rights: list[dict]) -> None:
    with pytest.raises(ValidationError):
        AnswerBank(work_rights=rights)


def test_put_refuses_unknown_keys(client: TestClient) -> None:
    response = client.put("/api/answers", json={"answers": {"nope": "x"}}, headers=UI)
    assert response.status_code == 422


def test_works_without_a_profile(home) -> None:
    app = create_app(Settings(home=home, port=PORT), compiler=None, rewriter=None)
    client = TestClient(app, base_url=f"http://127.0.0.1:{PORT}")
    assert client.get("/api/answers").json()["from_resume"] == {}


def test_keep_custom_replaces_the_same_question_and_stops_when_full() -> None:
    from app.answers.model import MAX_CUSTOM, BankFull, keep_custom

    bank = AnswerBank(custom=(CustomAnswer(question="Why us?", answer="Old."),))
    replaced, was = keep_custom(bank, CustomAnswer(question="WHY  us", answer="New."))
    assert was and replaced.custom == (CustomAnswer(question="WHY  us", answer="New."),)
    added, was = keep_custom(bank, CustomAnswer(question="Why now?", answer="Timing."))
    assert not was and len(added.custom) == 2
    full = AnswerBank(custom=tuple(CustomAnswer(question=f"Q{i}?", answer="A") for i in range(MAX_CUSTOM)))
    with pytest.raises(BankFull):
        keep_custom(full, CustomAnswer(question="One more?", answer="A"))
    assert keep_custom(full, CustomAnswer(question="q0", answer="B"))[1] is True
