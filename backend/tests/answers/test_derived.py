from app.answers.derived import resume_extras
from app.models.resume import DateRange, Education, Experience, Header, Resume

HEADER = Header(name="Alex Example", email="a@example.com")


def test_reads_gpa_graduation_and_internships() -> None:
    resume = Resume(
        header=HEADER,
        education=(
            Education(
                id="uoft",
                school="University of Toronto",
                degree="BASc in Computer Engineering",
                dates=DateRange(start="2019-09", end="2024-04"),
                details=("Dean's list", "CGPA: 3.85 / 4.0"),
            ),
        ),
        experience=(
            Experience(id="a", title="Software Engineering Intern", company="A"),
            Experience(id="b", title="Co-op Developer", company="B"),
            Experience(id="c", title="Software Developer", company="C"),
        ),
    )
    assert resume_extras(resume) == {"gpa": "3.85/4.0", "graduation_date": "April 2024", "internship_count": "2"}


def test_says_nothing_it_cannot_read() -> None:
    resume = Resume(
        header=HEADER,
        education=(Education(id="s", school="S", degree="BSc", dates=DateRange(start="2024-09", end="present")),),
    )
    assert resume_extras(resume) == {}
