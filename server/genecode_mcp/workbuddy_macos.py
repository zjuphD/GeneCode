"""Install the authenticated WorkBuddy loopback adapter in this macOS login only."""
from __future__ import annotations

import argparse
import json
import os
import plistlib
import re
import socket
import subprocess
import tempfile
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from .pair import WORKBUDDY_TOKEN, _write, install, load_http_token

LABEL = "local.genecode.workbuddy"


def launch_config(project: Path, data: Path, port: int) -> dict:
    return {
        "Label": LABEL,
        "ProgramArguments": [
            sys.executable, "-I", "-m", "genecode_mcp", "--panel", "workbuddy",
            "--transport", "streamable-http", "--http-port", str(port),
            "--http-token-file", str(data / WORKBUDDY_TOKEN),
            "--shared", "--root", str(project), "--data-dir", str(data),
        ],
        "RunAtLoad": True,
        "KeepAlive": {"SuccessfulExit": False},
        "ThrottleInterval": 10,
        "Umask": 0o077,
    }


def select_port(home: Path, requested: int | None) -> int:
    if requested is not None:
        if not 1024 <= requested <= 65535:
            raise ValueError("Use an unprivileged TCP port between 1024 and 65535.")
        return requested
    config = home / "mcp.json"
    if config.is_file() and not config.is_symlink():
        service = json.loads(config.read_text(encoding="utf-8-sig")).get("mcpServers", {}).get("genecode", {})
        if isinstance(service, dict) and service.get("genecodeManaged") is True:
            match = re.fullmatch(r"http://127\.0\.0\.1:([0-9]+)/mcp", str(service.get("url")))
            if match:
                return select_port(home, int(match[1]))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def check_service(port: int, data: Path) -> None:
    # Do not send any secret during the unauthenticated port check.
    load_http_token(data / WORKBUDDY_TOKEN)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for _ in range(40):
        try:
            with opener.open(f"http://127.0.0.1:{port}/mcp", timeout=1):
                break
        except urllib.error.HTTPError as exc:
            if exc.code == 401:
                return
            break
        except urllib.error.URLError:
            time.sleep(0.25)
    raise RuntimeError("The GeneCode service did not start with authentication. Check launchctl and the port.")


def managed_upgrade(old: str, new: str) -> bool:
    """Only replace a previous versioned interpreter in an otherwise identical login item."""
    try:
        previous, desired = plistlib.loads(old.encode()), plistlib.loads(new.encode())
        before = Path(previous["ProgramArguments"][0])
        after = Path(desired["ProgramArguments"][0])
        runtimes = Path.home() / ".local/share/genecode/runtimes"
        for exe in (before, after):
            if (exe.parents[2] != runtimes or exe.parts[-2:] != ("bin", "python")
                    or not re.fullmatch(r"[0-9]+[.][0-9]+[.][0-9]+", exe.parents[1].name)):
                return False
        previous["ProgramArguments"][0] = str(after)
        return previous == desired
    except (IndexError, KeyError, TypeError, ValueError, plistlib.InvalidFileException):
        return False


def reload_login_item(path, previous, new, domain, active, port, data):
    """Keep a backup and restore the prior managed service if the replacement fails."""
    target = f"{domain}/{LABEL}"
    backup = Path(tempfile.mkdtemp(prefix="login-backup-", dir=data)) / path.name
    _write(backup, previous)
    print("Login item backup", backup)
    if path.is_symlink() or path.read_text() != previous:
        raise RuntimeError("The login service was edited during installation.")
    if active:
        subprocess.run(["/bin/launchctl", "bootout", target], check=True)
    loaded = False
    try:
        _write(path, new)
        subprocess.run(["/bin/launchctl", "bootstrap", domain, str(path)], check=True)
        loaded = True
        check_service(port, data)
    except BaseException:
        if loaded:
            subprocess.run(["/bin/launchctl", "bootout", target], check=False)
        _write(path, previous)
        if active:
            subprocess.run(["/bin/launchctl", "bootstrap", domain, str(path)], check=True)
        raise


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--port", type=int)
    parser.add_argument("--install", action="store_true", help="Write WorkBuddy settings and start at login.")
    args = parser.parse_args()
    if sys.platform != "darwin":
        parser.error("For other platforms use genecode_mcp.pair --workbuddy-only --workbuddy-port PORT.")
    project, data = args.project.expanduser().resolve(), args.data_dir.expanduser().resolve()
    home = Path(os.environ.get("WORKBUDDY_HOME") or Path.home() / ".workbuddy").expanduser()
    path = Path.home() / "Library" / "LaunchAgents" / (LABEL + ".plist")
    port = select_port(home, args.port)
    plist = plistlib.dumps(launch_config(project, data, port)).decode("utf-8")
    if path.is_symlink():
        parser.error("Refusing to replace a linked login item.")
    previous = path.read_text() if path.exists() else None
    upgrading = previous is not None and previous != plist
    if upgrading and not managed_upgrade(previous, plist):
        parser.error(f"A different login item exists. Review before replacing {path}.")
    domain = f"gui/{os.getuid()}"
    target = f"{domain}/{LABEL}"
    active = subprocess.run(["/bin/launchctl", "print", target], capture_output=True).returncode == 0
    if active and not path.exists():
        parser.error(f"Another service owns {LABEL}.")
    if not active:
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind(("127.0.0.1", port))
    print(f"WorkBuddy login item {path} on 127.0.0.1 port {port}")
    install(project, data, Path.home() / ".codex", Path.home() / ".dsh", apply=args.install,
            workbuddy=home, workbuddy_only=True, workbuddy_port=port)
    if not args.install:
        return
    if upgrading:
        reload_login_item(path, previous, plist, domain, active, port, data)
    else:
        if not path.exists():
            _write(path, plist)
        if not active:
            subprocess.run(["/bin/launchctl", "bootstrap", domain, str(path)], check=True)
        check_service(port, data)
    print("GeneCode loopback service is ready. Check genecode in WorkBuddy's custom connectors.")


if __name__ == "__main__":
    main()
