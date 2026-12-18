"""Rehearse migration and rollback from a verified backup, using disposable data only."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
from contextlib import closing, contextmanager
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
LEGACY = "17054aa"
DB = Path("data/tailor.db")
ARCHIVE = Path("data/applications")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest().upper()


def verify(home, manifest, *, database=True):
    if database:
        assert digest(home / DB) == manifest["database_sha256"]
    expected = {entry["path"].replace("\\", "/"): entry["sha"] for entry in manifest["files"]}
    archive = home / ARCHIVE
    actual = {p.relative_to(archive).as_posix(): digest(p) for p in archive.rglob("*") if p.is_file()}
    assert actual == expected
    return len(actual)


def snapshot(home, columns=None):
    with closing(sqlite3.connect((home / DB).as_uri() + "?mode=ro", uri=True)) as conn:
        assert conn.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if columns is None:
            columns = {
                table: [row[1] for row in conn.execute(f"PRAGMA table_info({table})")]
                for table in ("applications", "queue", "application_events")
            }
        rows = {
            table: conn.execute(f"SELECT {', '.join(names)} FROM {table} ORDER BY rowid").fetchall()
            for table, names in columns.items()
        }
        if version == 12:
            assert conn.execute("SELECT count(*) FROM application_attempts").fetchone()[0] == 0
            assert conn.execute(
                "SELECT count(*) FROM queue q LEFT JOIN applications a ON a.id=q.application_id "
                "WHERE (q.application_id IS NOT NULL AND (a.id IS NULL OR q.apply_status <> 'applied')) "
                "OR (q.application_id IS NULL AND q.apply_status = 'applied')"
            ).fetchone()[0] == 0
        return version, columns, rows


def request(origin, path, *, data=None, headers=None):
    req = Request(origin + path, data=None if data is None else json.dumps(data).encode(),
                  headers={"X-Tailor-Client": "ui", "Origin": origin, "Content-Type": "application/json",
                           **(headers or {})})
    with urlopen(req, timeout=4) as reply:
        return reply.read()


@contextmanager
def serve(code, home, log):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = os.environ | {
        "TAILOR_HOME": str(home / "data"), "TAILOR_PORT": str(port), "TAILOR_AI_PROVIDER": "off",
        "TAILOR_AGENT_ENABLED": "0", "TAILOR_AI_FIELD_MATCH": "0", "TAILOR_UI_DIR": str(code / "frontend/dist"),
        "TAILOR_DEV": "0", "PYTHONPATH": str(code / "backend"), "PYTHONDONTWRITEBYTECODE": "1",
    }
    with log.open("wb") as out:
        process = subprocess.Popen([sys.executable, "-B", "-m", "app.main"], cwd=code / "backend",
                                   env=env, stdout=out, stderr=subprocess.STDOUT)
        try:
            for _ in range(80):
                if process.poll() is not None:
                    raise RuntimeError("Disposable backend exited during startup")
                try:
                    request(origin, "/api/health")
                except HTTPError:
                    raise
                except URLError:
                    time.sleep(0.25)
                else:
                    break
            else:
                raise RuntimeError("Disposable backend startup timed out")
            yield origin
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=10)


def main(backup):
    manifest = json.loads((backup / "verification.json").read_text(encoding="utf-8-sig"))
    with tempfile.TemporaryDirectory(prefix="tailor-release-rehearsal-") as directory:
        tmp = Path(directory)
        upgraded = tmp / "upgraded"
        legacy_data = tmp / "restored"
        for home in (upgraded, legacy_data):
            shutil.copytree(backup / "data", home / "data")
            files = verify(home, manifest)
        version, columns, rows = snapshot(legacy_data)
        assert version == 8
        with serve(ROOT, upgraded, tmp / "candidate.log") as origin:
            apps = len(json.loads(request(origin, "/api/applications"))["applications"])
            queue = len(json.loads(request(origin, "/api/queue"))["items"])
            assert apps == len(rows["applications"]) - sum(
                bool(row[columns["applications"].index("removed_at")]) for row in rows["applications"]
            )
            assert queue == len(rows["queue"])
            assert json.loads(request(origin, "/api/agent"))["enabled"] is False
            assert b'<div id="root">' in request(origin, "/")
        assert snapshot(upgraded, columns) == (12, columns, rows)
        verify(upgraded, manifest, database=False)

        legacy_code = tmp / "legacy"
        legacy_code.mkdir()
        archive_path = tmp / "legacy.tar"
        subprocess.run(["git", "archive", "--output", str(archive_path), LEGACY], cwd=ROOT, check=True)
        with tarfile.open(archive_path) as archive:
            archive.extractall(legacy_code, filter="data")
        reject = subprocess.run(
            [sys.executable, "-B", "-c",
             "import sys; from pathlib import Path; from app.export.store import connect; "
             "connect(Path(sys.argv[1])).__enter__()", str(upgraded / DB)],
            cwd=legacy_code / "backend", env=os.environ | {"PYTHONPATH": str(legacy_code / "backend")},
            capture_output=True, text=True,
        )
        assert reject.returncode and "newer tailor" in reject.stderr
        with serve(legacy_code, legacy_data, tmp / "rollback.log") as origin:
            assert len(json.loads(request(origin, "/api/applications"))["applications"]) == apps
            assert len(json.loads(request(origin, "/api/queue"))["items"]) == queue
            token = json.loads(request(origin, "/api/extension/pair", data={}))["token"]
            req = Request(origin + "/api/ext/attempts/match?url=https%3A%2F%2Fjobs.lever.co%2Fexample%2F123",
                          headers={"Authorization": f"Bearer {token}", "Origin": "chrome-extension://abcdefghijklmnop"})
            try:
                urlopen(req, timeout=4).close()
            except HTTPError as error:
                assert error.code == 404
            else:
                raise AssertionError("Legacy backend accepted the staged-attempt route")
        assert snapshot(legacy_data, columns) == (8, columns, rows)
        verify(legacy_data, manifest, database=False)
        print(f"Schema 8 -> 12 and restored schema 8: {len(rows['applications'])} application rows "
              f"({apps} visible), {queue} queue rows, {len(rows['application_events'])} history events, "
              f"{files} archive files verified by hash. Legacy mismatch refused.")
    verify(backup, manifest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backup", type=Path)
    main(parser.parse_args().backup.resolve())
