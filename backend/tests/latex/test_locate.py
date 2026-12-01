"""Finding pdflatex when PATH is stale (e.g. a terminal opened before MiKTeX was installed)."""

from pathlib import Path

from app.latex.compile import locate_pdflatex


def _exe(path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"")
    return path


def _no_path(_: str) -> None:
    return None


def test_prefers_path(tmp_path: Path) -> None:
    _exe(tmp_path / "local" / "Programs" / "MiKTeX" / "miktex" / "bin" / "x64" / "pdflatex.exe")
    env = {"LOCALAPPDATA": str(tmp_path / "local")}
    assert locate_pdflatex(env, which=lambda _: "C:/on/path/pdflatex.exe") == "C:/on/path/pdflatex.exe"


def test_finds_per_user_miktex(tmp_path: Path) -> None:
    exe = _exe(tmp_path / "local" / "Programs" / "MiKTeX" / "miktex" / "bin" / "x64" / "pdflatex.exe")
    env = {"LOCALAPPDATA": str(tmp_path / "local")}
    assert locate_pdflatex(env, which=_no_path) == str(exe)


def test_finds_system_miktex(tmp_path: Path) -> None:
    exe = _exe(tmp_path / "pf" / "MiKTeX" / "miktex" / "bin" / "x64" / "pdflatex.exe")
    env = {"ProgramFiles": str(tmp_path / "pf")}
    assert locate_pdflatex(env, which=_no_path) == str(exe)


def test_finds_newest_texlive(tmp_path: Path) -> None:
    _exe(tmp_path / "texlive" / "2023" / "bin" / "windows" / "pdflatex.exe")
    newest = _exe(tmp_path / "texlive" / "2025" / "bin" / "windows" / "pdflatex.exe")
    assert locate_pdflatex({}, which=_no_path, texlive_root=tmp_path / "texlive") == str(newest)


def test_none_when_absent(tmp_path: Path) -> None:
    env = {"LOCALAPPDATA": str(tmp_path / "a"), "ProgramFiles": str(tmp_path / "b")}
    assert locate_pdflatex(env, which=_no_path, texlive_root=tmp_path / "c") is None
