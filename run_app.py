"""
Start ADMS and open it in its own window.

    python run_app.py            local use, opens a window
    python run_app.py --lan      also reachable from phones on the same network
    python run_app.py --no-open  server only
"""

import argparse
import os
import shutil
import socket
import subprocess
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def is_adms(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api", timeout=2) as r:
            return b"ADMS API" in r.read()
    except (OSError, ValueError):
        return False


def is_free(port: int) -> bool:
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", port)) != 0


def open_window(url: str) -> None:
    """Edge and Chrome can show a page as an app window; otherwise use a tab."""
    candidates = [shutil.which(n) for n in ("msedge", "chrome", "google-chrome", "chromium")]
    for base in ("ProgramFiles(x86)", "ProgramFiles", "LocalAppData"):
        folder = os.environ.get(base)
        if folder:
            candidates += [
                Path(folder, "Microsoft/Edge/Application/msedge.exe"),
                Path(folder, "Google/Chrome/Application/chrome.exe"),
            ]
    for exe in candidates:
        if exe and Path(exe).exists():
            subprocess.Popen([str(exe), f"--app={url}"])
            return
    webbrowser.open(url)


def open_when_ready(port: int) -> None:
    for _ in range(240):
        if is_adms(port):
            open_window(f"http://localhost:{port}")
            return
        time.sleep(0.5)


def main() -> None:
    parser = argparse.ArgumentParser(description="Start ADMS")
    parser.add_argument("--port", type=int, default=int(os.getenv("PORT", "8000")))
    parser.add_argument("--lan", action="store_true", help="allow other devices on this network")
    parser.add_argument("--no-open", action="store_true", help="do not open a window")
    args = parser.parse_args()
    os.chdir(ROOT)  # data paths are relative to the project

    port = args.port
    while not is_free(port):
        if is_adms(port):
            print(f"ADMS is already running on port {port}.")
            if not args.no_open:
                open_window(f"http://localhost:{port}")
            return
        port += 1

    print(f"Starting ADMS on http://localhost:{port}\nClose this window to stop it.\n")
    if args.lan:
        print("Anyone on this network can use it. Set ADMS_API_KEY in .env to require a key.\n")
    if not args.no_open:
        threading.Thread(target=open_when_ready, args=(port,), daemon=True).start()

    import uvicorn

    uvicorn.run("api.main:app", host="0.0.0.0" if args.lan else "127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
