from pathlib import Path

from app.core.dotenv import load_env_file, parse_env


def test_parses_simple_lines() -> None:
    text = """
# a comment
TAILOR_PORT=8417
export TAILOR_DEV = 1
TAILOR_HOME="C:/Users/me/tailor data"
TAILOR_AI_MODEL='claude-sonnet-5-5'
TAILOR_AI_PROVIDER=local  # keep it on this machine
EMPTY=
"""
    assert parse_env(text) == {
        "TAILOR_PORT": "8417",
        "TAILOR_DEV": "1",
        "TAILOR_HOME": "C:/Users/me/tailor data",
        "TAILOR_AI_MODEL": "claude-sonnet-5-5",
        "TAILOR_AI_PROVIDER": "local",
        "EMPTY": "",
    }


def test_skips_malformed_lines() -> None:
    assert parse_env("not a setting\n1BAD=x\nGOOD=yes\n") == {"GOOD": "yes"}


def test_environment_wins_over_the_file(tmp_path: Path) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text("TAILOR_PORT=8417\nTAILOR_DEV=1\n", encoding="utf-8")
    environ = {"TAILOR_PORT": "9000"}
    applied = load_env_file(env_file, environ)
    assert applied == {"TAILOR_DEV": "1"}
    assert environ == {"TAILOR_PORT": "9000", "TAILOR_DEV": "1"}


def test_missing_file_changes_nothing(tmp_path: Path) -> None:
    environ: dict[str, str] = {}
    assert load_env_file(tmp_path / ".env", environ) == {}
    assert environ == {}


def test_reads_a_file_saved_with_a_bom(tmp_path: Path) -> None:
    env_file = tmp_path / ".env"
    env_file.write_bytes("\ufeffTAILOR_PORT=8417\n".encode())
    environ: dict[str, str] = {}
    load_env_file(env_file, environ)
    assert environ == {"TAILOR_PORT": "8417"}
