from app.extension.history import history, split_degree
from app.models.resume import Bullet, DateRange, Education, Experience, Header, Resume, SkillCategory, Variant


def _bullet(id_: str, *texts: str, preferred: str | None = None, retired: bool = False) -> Bullet:
    variants = tuple(Variant(id=f"{id_}-{i}", text=t) for i, t in enumerate(texts))
    return Bullet(id=id_, claims=(), variants=variants, preferred=preferred, retired=retired)


def test_split_degree() -> None:
    assert split_degree("Bachelor of Applied Science in Computer Engineering") == (
        "Bachelor of Applied Science",
        "Computer Engineering",
    )
    assert split_degree("BSc, Computer Science") == ("BSc", "Computer Science")
    assert split_degree("Honours Bachelor of Science") == ("Honours Bachelor of Science", "")


def test_history_reads_jobs_schools_and_skills() -> None:
    resume = Resume(
        header=Header(name="Alex Example", email="a@example.com"),
        experience=(
            Experience(
                id="acme",
                title="Developer",
                company="Acme",
                location="Toronto, ON",
                dates=DateRange(start="2024-05", end="present"),
                bullets=(
                    _bullet("b1", "Built X", "Shipped X", preferred="b1-1"),
                    _bullet("b2", "Old line", retired=True),
                ),
            ),
            Experience(id="old", title="Intern", company="Old Co", dates=DateRange(start="2022-01", end="2022-08")),
        ),
        education=(Education(id="uoft", school="University of Toronto", degree="BSc in Computer Science"),),
        skills=(
            SkillCategory(id="lang", label="Languages", items=("Python", "Go")),
            SkillCategory(id="tools", label="Tools", items=("python", "Docker")),
        ),
    )
    body = history(resume)
    assert body["jobs"][0] == {
        "title": "Developer",
        "company": "Acme",
        "location": "Toronto, ON",
        "start": "2024-05",
        "end": None,
        "current": True,
        "description": "- Shipped X",
    }
    assert body["jobs"][1]["end"] == "2022-08" and body["jobs"][1]["current"] is False
    assert body["schools"] == [
        {"school": "University of Toronto", "degree": "BSc", "field": "Computer Science", "location": "", "start": None, "end": None}
    ]
    assert body["skills"] == ["Python", "Go", "Docker"]
