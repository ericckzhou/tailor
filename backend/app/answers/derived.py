"""Answers the resume's body already gives, beyond its header: GPA, graduation date and internships.

They're suggestions like the header's: shown in the Profile form as what the resume says, used
by the extension until the user saves an answer of their own.
"""

from __future__ import annotations

import re

from app.models.resume import Resume

__all__ = ["resume_extras"]

_MONTHS = (
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
)  # fmt: skip
_GPA = re.compile(r"\b(?:c?gpa|grade point average)\b\s*(?:of)?\s*[:\-]?\s*(\d(?:\.\d+)?\s*(?:/\s*\d(?:\.\d+)?)?)", re.IGNORECASE)
_INTERNSHIP = re.compile(r"\b(intern(ship)?|co-?op|placement)\b", re.IGNORECASE)


def _month_name(year_month: str) -> str:
    year, month = year_month.split("-")
    return f"{_MONTHS[int(month) - 1]} {year}"


def resume_extras(resume: Resume) -> dict[str, str]:
    """GPA and graduation date of the first school, and how many jobs are internships or co-ops."""
    found: dict[str, str] = {}
    if resume.education:
        school = resume.education[0]
        for line in (school.degree, *school.details):
            match = _GPA.search(line)
            if match:
                found["gpa"] = re.sub(r"\s+", "", match.group(1))
                break
        if school.dates and school.dates.end != "present":
            found["graduation_date"] = _month_name(school.dates.end)
    if resume.experience:
        found["internship_count"] = str(sum(1 for job in resume.experience if _INTERNSHIP.search(job.title)))
    return found
