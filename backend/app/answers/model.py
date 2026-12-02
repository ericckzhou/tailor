"""The answers application forms keep asking for, saved once and reused by the browser extension.

Every answer is plain text, the way a form wants it ("Yes", "2 weeks", "Decline to self-identify"),
so the extension can type it into a text box or pick the option that reads the same. An empty
answer means "not set": the extension leaves that field for the user.

``FIELDS`` is the one list of known answers. The UI draws its form from it, the extension's
heuristics use its keys, and the AI field matcher is shown its descriptions (never the answers).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, field_validator

from app.models.resume import Header

__all__ = [
    "FIELDS",
    "FIELD_KEYS",
    "MAX_CUSTOM",
    "MAX_WORK_RIGHTS",
    "AnswerBank",
    "AnswerField",
    "BankFull",
    "CustomAnswer",
    "WorkRight",
    "keep_custom",
    "remove_custom",
    "resume_defaults",
]

MAX_ANSWER_CHARS = 2000
MAX_QUESTION_CHARS = 300
MAX_CUSTOM = 200
MAX_WORK_RIGHTS = 30
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")  # newlines and tabs are fine in a long answer


@dataclass(frozen=True)
class AnswerField:
    key: str
    group: str
    label: str
    description: str  # what forms call it; shown to the AI field matcher and as a hint in the UI


FIELDS: tuple[AnswerField, ...] = (
    AnswerField("first_name", "Contact", "First name", "Legal first / given name"),
    AnswerField("last_name", "Contact", "Last name", "Legal last / family name / surname"),
    AnswerField("preferred_name", "Contact", "Preferred name", "Preferred first name or nickname"),
    AnswerField("email", "Contact", "Email", "Email address"),
    AnswerField("phone", "Contact", "Phone", "Phone or mobile number"),
    AnswerField("phone_type", "Contact", "Phone type", "Phone device type: Mobile, Home or Work"),
    AnswerField("address", "Contact", "Street address", "Street address line"),
    AnswerField("city", "Contact", "City", "City of residence"),
    AnswerField("region", "Contact", "State / province", "State, province or region"),
    AnswerField("postal_code", "Contact", "Postal code", "ZIP or postal code"),
    AnswerField("country", "Contact", "Country", "Country of residence"),
    AnswerField("linkedin", "Links", "LinkedIn", "LinkedIn profile URL"),
    AnswerField("github", "Links", "GitHub", "GitHub profile URL"),
    AnswerField("website", "Links", "Website", "Personal website or portfolio URL"),
    AnswerField("current_company", "Work", "Current company", "Current or most recent employer"),
    AnswerField("current_title", "Work", "Current title", "Current or most recent job title"),
    AnswerField("years_experience", "Work", "Years of experience", "Total years of professional experience"),
    AnswerField(
        "work_authorization", "Work", "Authorized to work?",
        "Whether the candidate is legally authorized to work in the job's country (yes/no); "
        "the saved answer depends on the job's country",
    ),
    AnswerField(
        "needs_sponsorship", "Work", "Needs visa sponsorship?",
        "Whether the candidate will now or in the future require visa sponsorship (yes/no); "
        "the saved answer depends on the job's country",
    ),
    AnswerField(
        "over_18", "Work", "At least 18?",
        "Whether the candidate is at least 18 years old (yes/no); only for a question about the candidate's age",
    ),
    AnswerField("willing_to_relocate", "Work", "Willing to relocate?", "Whether the candidate would relocate (yes/no)"),
    AnswerField("start_date", "Work", "Earliest start / notice", "Earliest start date or notice period"),
    AnswerField("salary_expectation", "Work", "Salary expectation", "Desired or expected salary / compensation"),
    AnswerField("how_heard", "Work", "How did you hear about us?", "How or where the candidate found the job"),
    AnswerField(
        "former_employee", "Work", "Worked for the company before?",
        "Whether the candidate was previously employed by the hiring company or its affiliates (yes/no); "
        "never filled when the question names an employer on the resume",
    ),
    AnswerField(
        "degree_level", "Education", "Degree level",
        "Your highest degree as forms list it, e.g. Bachelor's or Bachelors - Honours; picked for your first school",
    ),
    AnswerField("field_of_study", "Education", "Field of study", "Major or field of study of your first school"),
    AnswerField("gpa", "Education", "GPA", "Grade point average of the most recent school, e.g. 3.8/4.0"),
    AnswerField("graduation_date", "Education", "Graduation date", "When the candidate graduated or will graduate, e.g. April 2025"),
    AnswerField(
        "internship_count", "Education", "Internships / co-ops completed",
        "How many internships or co-op terms the candidate has completed",
    ),
    AnswerField("gender", "Voluntary self-identification", "Gender", "Gender identity (EEO, voluntary)"),
    AnswerField("pronouns", "Voluntary self-identification", "Pronouns", "Pronouns"),
    AnswerField(
        "hispanic_latino", "Voluntary self-identification", "Hispanic or Latino?", "Whether Hispanic or Latino (EEO, voluntary)"
    ),
    AnswerField("race", "Voluntary self-identification", "Race / ethnicity", "Race or ethnicity (EEO, voluntary)"),
    AnswerField("veteran", "Voluntary self-identification", "Veteran status", "Protected veteran status (EEO, voluntary)"),
    AnswerField("disability", "Voluntary self-identification", "Disability status", "Disability status (EEO, voluntary)"),
)  # fmt: skip
FIELD_KEYS: frozenset[str] = frozenset(f.key for f in FIELDS)


def _no_control_chars(value: str) -> str:
    if _CONTROL.search(value):
        raise ValueError("must not contain control characters")
    return value


Answer = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=MAX_ANSWER_CHARS), AfterValidator(_no_control_chars)
]
Question = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_QUESTION_CHARS),
    AfterValidator(_no_control_chars),
]


class CustomAnswer(BaseModel):
    """A question the user answered once, e.g. "Why do you want to work here?" kept as a template."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    question: Question
    answer: Answer


YesNo = Literal["Yes", "No", ""]
Country = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80), AfterValidator(_no_control_chars)
]


class WorkRight(BaseModel):
    """Whether the user may work in ``country`` and needs a visa there. These answer the two work
    questions for a job in that country; ``answers`` holds the ones for anywhere else."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    country: Country
    authorized: YesNo = ""
    sponsorship: YesNo = ""


def _same_country(text: str) -> str:
    return " ".join(re.sub(r"[^\w\s]", " ", text.casefold()).split())


class AnswerBank(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    answers: dict[str, Answer] = {}
    custom: tuple[CustomAnswer, ...] = Field(default=(), max_length=MAX_CUSTOM)
    work_rights: tuple[WorkRight, ...] = Field(default=(), max_length=MAX_WORK_RIGHTS)

    @field_validator("work_rights")
    @classmethod
    def _one_per_country(cls, rights: tuple[WorkRight, ...]) -> tuple[WorkRight, ...]:
        seen: set[str] = set()
        for right in rights:
            key = _same_country(right.country)
            if key in seen:
                raise ValueError(f"{right.country} is listed twice")
            seen.add(key)
        return rights

    @field_validator("answers")
    @classmethod
    def _known_keys(cls, answers: dict[str, str]) -> dict[str, str]:
        unknown = sorted(set(answers) - FIELD_KEYS)
        if unknown:
            raise ValueError(f"unknown answers: {', '.join(unknown)}")
        return {key: value for key, value in answers.items() if value}  # an empty answer is "not set"


class BankFull(ValueError):
    """The bank already holds ``MAX_CUSTOM`` questions."""


def _same_question(text: str) -> str:
    return " ".join(re.sub(r"[^\w\s]", " ", text.casefold()).split())


def keep_custom(bank: AnswerBank, item: CustomAnswer) -> tuple[AnswerBank, bool]:
    """``bank`` with ``item`` kept: it replaces the answer to the same question (case and punctuation aside),
    else it is added at the end. Returns the new bank and whether an answer was replaced."""
    key = _same_question(item.question)
    for index, existing in enumerate(bank.custom):
        if _same_question(existing.question) == key:
            custom = (*bank.custom[:index], item, *bank.custom[index + 1 :])
            return bank.model_copy(update={"custom": custom}), True
    if len(bank.custom) >= MAX_CUSTOM:
        raise BankFull(f"you already keep {MAX_CUSTOM} questions; delete some on the Profile tab first")
    return bank.model_copy(update={"custom": (*bank.custom, item)}), False


def remove_custom(bank: AnswerBank, question: str) -> tuple[AnswerBank, bool]:
    """``bank`` without the answer to ``question`` (case and punctuation aside), and whether there was one."""
    key = _same_question(question)
    custom = tuple(item for item in bank.custom if _same_question(item.question) != key)
    return bank.model_copy(update={"custom": custom}), len(custom) != len(bank.custom)


_LINK_HOSTS = (("linkedin", "linkedin.com"), ("github", "github.com"))


def _link_key(url: str, label: str) -> str:
    lowered = f"{url} {label}".lower()
    for key, host in _LINK_HOSTS:
        if host in lowered or key in lowered:
            return key
    return "website"


def _absolute(url: str) -> str:
    return url if re.match(r"^https?://", url, re.IGNORECASE) else f"https://{url}"


def resume_defaults(header: Header) -> dict[str, str]:
    """Answers the resume header already gives: name, email, phone, city and links."""
    found: dict[str, str] = {"email": header.email}
    parts = header.name.split()
    if len(parts) >= 2:
        found["first_name"], found["last_name"] = parts[0], " ".join(parts[1:])
    elif parts:
        found["first_name"] = parts[0]
    if header.phone:
        found["phone"] = header.phone
        found["phone_type"] = "Mobile"
    if header.location:
        place = [p.strip() for p in header.location.split(",") if p.strip()]
        if place:
            found["city"] = place[0]
        if len(place) >= 2:
            found["region"] = place[1]
        if len(place) >= 3:
            found["country"] = place[-1]
    for link in header.links:
        if "@" in link.url and "/" not in link.url:  # a mailto shown as a link
            continue
        found.setdefault(_link_key(link.url, link.label), _absolute(link.url.removeprefix("mailto:")))
    return found
