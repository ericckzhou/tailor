"""Windows integration smoke: python scripts/smoke_run_tailor.py."""

import json
import os
import re
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]


def main():
    launcher = ROOT / "run-tailor.cmd"
    assert launcher.is_file(), "Missing Windows Tailor launcher: run-tailor.cmd"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    scratch = Path(os.environ["TAILOR_SMOKE_TMP"] if "TAILOR_SMOKE_TMP" in os.environ else tempfile.gettempdir())
    with tempfile.TemporaryDirectory(prefix="tailor-smoke-", dir=scratch) as temp:
        work = Path(temp)
        env = dict(os.environ, TAILOR_PORT=str(port), TAILOR_HOME=str(work / "private"),
                   TAILOR_AI_PROVIDER="off", TAILOR_UI_DIR=str(ROOT / "frontend" / "dist"))
        log_path = work / "launcher.log"
        with log_path.open("wb") as log:
            proc = subprocess.Popen(f'cmd.exe /d /c ""{launcher}""', cwd=work, env=env,
                                    stdout=log, stderr=subprocess.STDOUT)
        url = f"http://127.0.0.1:{port}"
        try:
            deadline = time.monotonic() + 90
            while True:
                assert proc.poll() is None, f"Launcher exited with status {proc.returncode}"
                try:
                    with urlopen(f"{url}/api/health", timeout=1) as response:
                        assert json.load(response) == {"status": "ok"}
                    break
                except (URLError, TimeoutError):
                    assert time.monotonic() < deadline, "Tailor did not become healthy"
                    time.sleep(0.25)
            with urlopen(url, timeout=5) as response:
                html = response.read().decode()
            asset = re.search(r'<script[^>]+src="(/assets/[^\"]+\.js)"', html)
            assert asset, "Tailor did not serve the built frontend"
            with urlopen(url + asset[1], timeout=5) as response:
                assert response.read(), "Frontend JS bundle was empty"
            dist = ROOT / "extension" / "dist"
            manifest = json.loads((dist / "manifest.json").read_text(encoding="utf-8"))
            assert manifest["manifest_version"] == 3
            assert (dist / manifest["background"]["service_worker"]).stat().st_size > 0
            print("Verified backend health, served frontend bundle, and unpacked extension build.")
        except Exception:
            print(log_path.read_text(encoding="utf-8", errors="replace"))
            raise
        finally:
            if proc.poll() is None:
                subprocess.run(["taskkill.exe", "/PID", str(proc.pid), "/T", "/F"], check=True)
            proc.wait(timeout=10)


if __name__ == "__main__":
    main()
