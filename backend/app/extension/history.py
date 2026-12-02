"""The work history, schools and skills an application form's experience step asks for, read off a resume.

Workday and similar forms want each job and school typed in again as its own entry. This is that
list, in the resume's order, with each job's bullets as plain text for its description box.
"""

from __future__ import annotations

import re

from app.models.resume import Bullet, DateRange, Education, Experience, Resume

__all__ = ["history", "split_degree"]

MAX_SKILLS = 40


def _text(bullet: Bullet) -> str:
    """The wording the resume uses: the picked one, else the first."""
    chosen = next((v for v in bullet.variants if v.id == bullet.preferred), bullet.variants[0])
    return chosen.text


def _start(dates: DateRange | None) -> str | None:
    return dates.start if dates else None


def _end(dates: DateRange | None) -> str | None:
    return dates.end if dates and dates.end != "present" else None


def _job(job: Experience) -> dict:
    lines = [f"- {_text(b)}" for b in job.bullets if not b.retired]
    return {
        "title": job.title,
        "company": job.company,
        "location": job.location or "",
        "start": _start(job.dates),
        "end": _end(job.dates),
        "current": bool(job.dates and job.dates.end == "present"),
        "description": "\n".join(lines),
    }


# "Bachelor of Applied Science in Computer Engineering", "BSc, Computer Science", "BA (Hons.) Economics"
_FIELD_AFTER = re.compile(r"\s+in\s+|,\s*|\s+[-–—]\s+")


def split_degree(degree: str) -> tuple[str, str]:
    """``degree`` as (the degree, its field of study); the field is "" when the line doesn't name one."""
    parts = _FIELD_AFTER.split(degree.strip(), maxsplit=1)
    if len(parts) == 2 and parts[1].strip():
        return parts[0].strip(), parts[1].strip()
    return degree.strip(), ""


def _school(school: Education) -> dict:
    degree, field = split_degree(school.degree)
    return {
        "school": school.school,
        "degree": degree,
        "field": field,
        "location": school.location or "",
        "start": _start(school.dates),
        "end": _end(school.dates),
    }


def history(resume: Resume) -> dict:
    """Jobs and schools in the resume's order, and its skills without repeats (at most ``MAX_SKILLS``)."""
    skills: list[str] = []
    seen: set[str] = set()
    for category in resume.skills:
        for item in category.items:
            key = item.casefold().strip()
            if key and key not in seen:
                seen.add(key)
                skills.append(item.strip())
    return {
        "jobs": [_job(j) for j in resume.experience],
        "schools": [_school(s) for s in resume.education],
        "skills": skills[:MAX_SKILLS],
    }
