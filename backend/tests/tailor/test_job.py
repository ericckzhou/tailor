import pytest

from app.tailor.job import JobMeta, guess_job

CASES = {
    "labels": (
        "Company: Acme Corp\nJob Title: Backend Developer\nLocation: Remote\n\nRequirements\n- Python",
        JobMeta(company="Acme Corp", role="Backend Developer"),
    ),
    "linkedin": (
        "Acme Robotics\nSoftware Developer Intern\nToronto, ON · 2 days ago · Over 100 applicants\n\n"
        "About the job\nYou will build things.",
        JobMeta(company="Acme Robotics", role="Software Developer Intern"),
    ),
    "indeed": (
        "Software Engineer\nGlobex Inc.\nToronto, ON\nFull-time\n\nResponsibilities\n- Ship code",
        JobMeta(company="Globex Inc.", role="Software Engineer"),
    ),
    "greenhouse": (
        "Senior Software Engineer, Payments\nat Initech\nRemote - Canada\n\nAbout the role\nStuff.",
        JobMeta(company="Initech", role="Senior Software Engineer, Payments"),
    ),
    "role at company": (
        "Data Scientist at Hooli\n\nWhat you'll do\n- Models",
        JobMeta(company="Hooli", role="Data Scientist"),
    ),
    "lever company first": (
        "Wealthsimple - Backend Developer\n\nWe build money tools.",
        JobMeta(company="Wealthsimple", role="Backend Developer"),
    ),
    "lever role first": (
        "Full Stack Developer | Umbrella Health\n\nAbout us",
        JobMeta(company="Umbrella Health", role="Full Stack Developer"),
    ),
    "prose": (
        "We move fast.\nNorthwind Traders is hiring a Data Analyst to join our insights team.\n\nRequirements\n- SQL",
        JobMeta(company="Northwind Traders", role="Data Analyst"),
    ),
    "about heading": (
        "Platform Engineer\n\nAbout Contoso\nContoso builds clouds.\n\nAbout the role\nYou will run Kubernetes.",
        JobMeta(company="Contoso", role="Platform Engineer"),
    ),
    "at company we": (
        "At Vandelay Industries, we import and export.\nWe are looking for a Junior QA Analyst who loves testing.",
        JobMeta(company="Vandelay Industries", role="Junior QA Analyst"),
    ),
    "stacked labels": (
        "About the job\nCompany\n\nQualcomm Canada ULC\n\nJob Area\n\n"
        "Engineering Group, Engineering Group > Software Engineering\n\nGeneral Summary\n\n"
        "As a leading technology innovator, Qualcomm pushes the boundaries of what's possible.",
        JobMeta(company="Qualcomm Canada ULC", role=None),
    ),
    "stacked labels with colons": (
        "Company:\nAcme Corp\nDepartment:\nPlatform Engineering\nJob Title:\nFirmware Engineer\n\nAbout us",
        JobMeta(company="Acme Corp", role="Firmware Engineer"),
    ),
    "intro beats a header naming the parent company": (
        "Highspring\nSoftware Developer\nApply\nlocations\nToronto\ntime type\nFull time\nposted on\n"
        "Posted Today\njob requisition id\nR71079\nJob Summary:\n\n"
        "At Helm Operations, we make software that powers the maritime industry.",
        JobMeta(company="Helm Operations", role="Software Developer"),
    ),
    "nothing": ("Requirements\n- Python\n- SQL\nNice to have\n- React", JobMeta(company=None, role=None)),
}


@pytest.mark.parametrize("text, expected", CASES.values(), ids=CASES.keys())
def test_guess_job(text: str, expected: JobMeta) -> None:
    assert guess_job(text) == expected


@pytest.mark.parametrize(
    "text",
    [
        "Software Engineer\n\nAbout the role\nGreat.",
        "Software Engineer\n\nJoin our team and Join Us today.",
        "Software Engineer\n\nAbout you\nCurious.",
        "Software Engineer\nToronto, ON\n",
        "Software Engineer\nRequirements\n- Go",
    ],
)
def test_no_company_from_headings_pronouns_or_locations(text: str) -> None:
    assert guess_job(text) == JobMeta(company=None, role="Software Engineer")


def test_prose_role_stops_at_clause() -> None:
    assert guess_job("We are seeking a talented, driven person.").role is None
    assert guess_job("We're looking for an ML Engineer with 3 years of PyTorch.").role == "ML Engineer"


def test_ignores_long_or_bulleted_lines() -> None:
    text = "- Work with engineers and designers to ship features\nYou will partner with the product manager on roadmap planning every quarter."
    assert guess_job(text) == JobMeta(company=None, role=None)


def test_caps_length() -> None:
    meta = guess_job("Company: " + "A" * 500 + "\nRole: Engineer")
    assert meta.company is None
    assert meta.role == "Engineer"
