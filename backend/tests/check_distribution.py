"""Check licensing metadata and payload in both Python distributions."""
from email.parser import BytesParser
from pathlib import Path, PurePosixPath
import sys
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
LICENSE_FILES = ["LICENSE","THIRD_PARTY_NOTICES.md","licenses/jake-resume-MIT.txt","licenses/sb2nov-resume-MIT.txt"]
SOURCE_FILES = {".gitignore", "pyproject.toml", "PKG-INFO", *LICENSE_FILES}

TEMPLATE = "app/latex/templates/preamble.tex"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_metadata(data):
    metadata = BytesParser().parsebytes(data)
    require(metadata["Name"] == "tailor", "wrong project name in package metadata")
    require(metadata["License-Expression"] == "AGPL-3.0-only", "wrong or missing SPDX expression")
    require(
        set(metadata.get_all("License-File", [])) == set(LICENSE_FILES),
        "metadata must declare every required license and notice file",
    )


def check_legal_files(read, prefix):
    for name in LICENSE_FILES:
        published = read(f"{prefix}{name}").replace(b"\r\n", b"\n")
        expected = (ROOT / name).read_bytes().replace(b"\r\n", b"\n")
        require(bool(expected.strip()) and published == expected, f"missing or altered {name}")


def check_wheel(path):
    with zipfile.ZipFile(path) as wheel:
        files = [name for name in wheel.namelist() if not name.endswith("/")]
        (metadata_path,) = (name for name in files if name.endswith(".dist-info/METADATA"))
        dist_info = metadata_path.removesuffix("METADATA")
        require("app/__init__.py" in files, "application package is missing from the wheel")
        require(
            all(name.startswith((dist_info, "app/")) for name in files),
            "wheel contains files outside the application package and its metadata",
        )
        check_metadata(wheel.read(metadata_path))
        check_legal_files(wheel.read, f"{dist_info}licenses/")
        check_template_notice(wheel.read(TEMPLATE))


def check_sdist(path):
    with tarfile.open(path, "r:gz") as sdist:
        files = [member for member in sdist.getmembers() if not member.isdir()]
        (metadata_path,) = (
            member.name for member in files
            if len(PurePosixPath(member.name).parts) == 2 and member.name.endswith("/PKG-INFO")
        )
        root = metadata_path.removesuffix("PKG-INFO")
        require(
            all(
                member.isfile() and member.name.startswith(root)
                and (
                    member.name.removeprefix(root) in SOURCE_FILES
                    or member.name.startswith(f"{root}app/")
                )
                for member in files
            ),
            "source distribution contains files outside the source allowlist",
        )

        def read(name):
            with sdist.extractfile(name) as stream:
                return stream.read()

        check_metadata(read(metadata_path))
        check_legal_files(read, root)
        check_template_notice(read(root + TEMPLATE))


def check_template_notice(template):
    text = template.decode("utf-8").replace("\r\n", "\n")
    comments = "\n".join(line.removeprefix("% ") if line != "%" else "" for line in text.splitlines())
    for name in LICENSE_FILES[2:]:
        notice = (ROOT / name).read_text(encoding="utf-8").strip()
        require(notice in comments, f"exported LaTeX template is missing {name}")


if __name__ == "__main__":
    require(
        (ROOT / "LICENSE").read_text(encoding="utf-8")
        == (ROOT.parent / "LICENSE").read_text(encoding="utf-8"),
        "backend and repository license text differ",
    )
    dist = Path(sys.argv[1])
    (wheel,) = dist.glob("*.whl")
    (sdist,) = dist.glob("*.tar.gz")
    check_wheel(wheel)
    check_sdist(sdist)
    print(f"Verified {wheel.name} and {sdist.name}")
