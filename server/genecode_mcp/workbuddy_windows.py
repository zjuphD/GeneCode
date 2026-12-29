"""Configure or start GeneCode's authenticated WorkBuddy service on Windows."""
import argparse
import json
from pathlib import Path
import re
import socket
import subprocess
import sys

from genecode_mcp import __version__
from genecode_mcp.pair import WORKBUDDY_TOKEN, _write, install, load_http_token
# These helpers build and probe a loopback command without invoking launchctl.
from genecode_mcp.workbuddy_macos import check_service, launch_config, select_port

BASE = Path.home() / ".local" / "share" / "genecode"
DATA = BASE / "paired"
LAUNCHER = BASE / f"workbuddy-windows-{__version__}"
SETTINGS = LAUNCHER / "paths.json"
CMD = "Start-WorkBuddy-GeneCode.cmd"


def connector(home):
    path = home / "mcp.json"
    if path.is_symlink():
        raise ValueError("Refusing a linked WorkBuddy configuration.")
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8")).get("mcpServers", {}).get("genecode")


def validate(service):
    match = re.fullmatch(r"http://127\.0\.0\.1:([0-9]+)/mcp", str(service.get("url")))
    if (service.get("type") != "http" or service.get("genecodeManaged") is not True
            or not match or not 1024 <= int(match[1]) <= 65535):
        raise ValueError("Expected a managed GeneCode connector on IPv4 loopback.")
    token = load_http_token(DATA / WORKBUDDY_TOKEN)
    if service.get("headers", {}).get("Authorization") != f"Bearer {token}":
        raise ValueError("The WorkBuddy connector and private token do not match.")
    return int(match[1])


def launcher_script():
    return rf"""@echo off
setlocal DisableDelayedExpansion
set "python=%USERPROFILE%\.local\share\genecode\runtimes\{__version__}\Scripts\python.exe"
if not exist "%python%" goto missing
"%python%" -I -X utf8 -m genecode_mcp.workbuddy_windows
if errorlevel 1 goto failed
exit /b 0
:missing
echo Run the GeneCode installer again to repair the missing runtime.
:failed
if not defined GENECODE_NO_PAUSE pause
exit /b 1
"""


def configure(project, home):
    files = {LAUNCHER / CMD: launcher_script()}
    files[SETTINGS] = json.dumps({"project": str(project), "home": str(home)}, indent=2) + "\n"
    if LAUNCHER.is_symlink():
        raise ValueError("Refusing a linked launcher directory.")
    for path, body in files.items():
        if path.is_symlink() or (path.exists() and path.read_text(encoding="utf-8") != body):
            raise ValueError(f"Existing launcher differs. Review {path} before installing.")
    current = connector(home)
    if current is not None:
        # A manual pairing may belong to a different private workspace.
        port = validate(current)
    else:
        port = select_port(home, None)
    install(project, DATA, Path.home() / ".codex", Path.home() / ".dsh", apply=True,
            workbuddy=home, workbuddy_only=True, workbuddy_port=port)
    for path, body in files.items():
        if not path.exists():
            _write(path, body)
    print(f"After signing in to Windows again, run {LAUNCHER / CMD}.")
    # A repeat install may encounter the already running service. Leave it alone.
    start(existing=current is not None)


def start(*, existing=False):
    settings = json.loads(SETTINGS.read_text(encoding="utf-8"))
    project, home = Path(settings["project"]), Path(settings["home"])
    if not project.is_dir() or not DATA.is_dir():
        raise ValueError("Missing project or private workspace. Check the installed paths.")
    port = validate(connector(home) or {})
    # Never probe a busy port with the user's token or claim an unknown listener.
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            sock.bind(("127.0.0.1", port))
        except OSError as exc:
            if existing:
                print(f"Port {port} is busy. No new process started. Service not verified. "
                      "Check the connector and use the new launcher after signing in again.", file=sys.stderr)
                return
            raise RuntimeError(f"Port {port} unavailable. Check whether GeneCode is running. No new process started.") from exc

    args = launch_config(project, DATA, port)["ProgramArguments"]
    log = DATA / "workbuddy-service.log"
    with log.open("ab") as sink:
        proc = subprocess.Popen(args, cwd=LAUNCHER, stdin=subprocess.DEVNULL, stdout=sink, stderr=sink,
                                creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        check_service(port, DATA)
    except RuntimeError:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=10)
        raise
    if proc.poll() is not None:
        raise RuntimeError(f"GeneCode stopped during startup. Check {log}.")
    print(f"GeneCode listening on 127.0.0.1:{port}. Check the connector in WorkBuddy.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--configure", type=Path, nargs=2, metavar=("PROJECT", "WORKBUDDY_HOME"))
    opt = parser.parse_args()
    if sys.platform != "win32":
        parser.error("Use the GeneCode Windows runtime.")
    try:
        if opt.configure:
            configure(*opt.configure)
        else:
            start()
    except (KeyError, AttributeError, TypeError, json.JSONDecodeError):
        parser.error("Unexpected WorkBuddy settings. Review mcp.json and the launcher paths.")
    except (OSError, RuntimeError, ValueError) as exc:
        parser.error(str(exc))
