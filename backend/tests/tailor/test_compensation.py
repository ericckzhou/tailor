import pytest

from app.tailor.compensation import Compensation, annual, format_compensation, guess_compensation

CASES = {
    "us range": (
        "Software Engineer\n\nThe base salary range for this role is $120,000 - $150,000.",
        Compensation(120_000, 150_000, "USD", "year"),
    ),
    "en dash k": ("Compensation: $120K–$160K", Compensation(120_000, 160_000, "USD", "year")),
    "shared k": ("Pay range: $120-150k per year", Compensation(120_000, 150_000, "USD", "year")),
    "code after": ("Salary: 95,000 - 110,000 CAD annually", Compensation(95_000, 110_000, "CAD", "year")),
    "code before": ("Salary: CAD 95,000 to 110,000", Compensation(95_000, 110_000, "CAD", "year")),
    "canadian dollar sign": ("CA$85,000 – CA$100,000 a year", Compensation(85_000, 100_000, "CAD", "year")),
    "dollar with CAD on line": ("Pay: $40 - $45 per hour (CAD)", Compensation(40, 45, "CAD", "hour")),
    "hourly": ("Hourly rate: $28.50/hr", Compensation(28.5, 28.5, "USD", "hour")),
    "small amount means hourly": ("Wage: $32 - $38", Compensation(32, 38, "USD", "hour")),
    "monthly": ("Stipend: €3,000 per month", Compensation(3_000, 3_000, "EUR", "month")),
    "pounds": ("Salary £60k - £75k", Compensation(60_000, 75_000, "GBP", "year")),
    "between and": ("We offer between $100,000 and $130,000 base.", Compensation(100_000, 130_000, "USD", "year")),
    "decimals": ("Base pay: $142,000.00 - $210,000.00", Compensation(142_000, 210_000, "USD", "year")),
    "pay line wins over revenue line": (
        "We have raised $50,000,000 and serve $2,000,000 customers.\n\nSalary: $90,000 - $100,000",
        Compensation(90_000, 100_000, "USD", "year"),
    ),
}


@pytest.mark.parametrize("text, expected", CASES.values(), ids=CASES.keys())
def test_guess_compensation(text: str, expected: Compensation) -> None:
    assert guess_compensation(text) == expected


@pytest.mark.parametrize(
    "text",
    [
        "Requirements\n- 5+ years of Python",
        "We raised $150M in Series C funding.",
        "Our revenue is $3 billion.",
        "401(k) matching and 20 days of PTO.",
        "Salary: competitive",
        "Experience with 100,000 requests per second",
        "",
    ],
)
def test_no_compensation(text: str) -> None:
    assert guess_compensation(text) is None


@pytest.mark.parametrize("pay", [case[1] for case in CASES.values()], ids=CASES.keys())
def test_format_reads_back(pay: Compensation) -> None:
    assert guess_compensation(format_compensation(pay)) == pay


def test_format() -> None:
    assert format_compensation(Compensation(120_000, 150_000, "USD", "year")) == "$120,000 – $150,000 / year"
    assert format_compensation(Compensation(28.5, 28.5, "USD", "hour")) == "$28.50 / hour"
    assert format_compensation(Compensation(90_000, 90_000, "CHF", "year")) == "90,000 CHF / year"


def test_annual() -> None:
    assert annual(50, "hour") == 104_000
    assert annual(5_000, "month") == 60_000
    assert annual(120_000, "year") == 120_000
