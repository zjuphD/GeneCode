"""Configure or start GeneCode's authenticated WorkBuddy service on Windows."""
import argparse
import http.client
from contextlib import redirect_stderr, redirect_stdout
import json
from pathlib import Path
import re
import socket
import subprocess
import sys

from genecode_mcp import __version__, windows_startup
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
    return json.loads(path.read_text(encoding="utf-8-sig")).get("mcpServers", {}).get("genecode")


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


def configure(project, home, *, autostart=True):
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
    # Reject an unrelated shortcut before changing the connector or its credentials.
    windows_startup.existing(windows_startup.startup_path(), BASE)
    install(project, DATA, Path.home() / ".codex", Path.home() / ".dsh", apply=True,
            workbuddy=home, workbuddy_only=True, workbuddy_port=port)
    for path, body in files.items():
        if not path.exists():
            _write(path, body)
    windows_startup.set_startup(BASE, autostart)
    print(f"Manual recovery launcher: {LAUNCHER / CMD}")
    # A repeat install may encounter the already running service. Leave it alone.
    if start(existing=current is not None):
        print("Configured WorkBuddy. Restart it and review the local connector.")


def _check_existing_port(port: int) -> None:
    # Never send credentials to an unverified listener or follow a redirect.
    # Older GeneCode services also return 401, so this cannot prove the version.
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
    try:
        conn.request("GET", "/mcp")
        if conn.getresponse().status == 401:
            return
    except (OSError, http.client.HTTPException):
        pass
    finally:
        conn.close()
    raise RuntimeError(
        f"Port {port} is unavailable and the GeneCode connector did not respond as expected. "
        "No new process started. Check the port, then sign out and back in or use the manual launcher."
    )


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
                _check_existing_port(port)
                print(f"Port {port} is busy. No new process started. Service and version not verified. "
                      "An older connector may still be running. Sign out of Windows and back in "
                      "to load the installed version. If startup is disabled, run the manual launcher after sign-in.",
                      file=sys.stderr)
                return False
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
    return True


def login():
    # pythonw has no console. Keep diagnostics local and do not start a second server.
    if not DATA.is_dir():
        return 1
    with (DATA / "workbuddy-service.log").open("a", encoding="utf-8") as log:
        with redirect_stdout(log), redirect_stderr(log):
            try:
                start(existing=True)
            except (KeyError, AttributeError, TypeError, OSError, RuntimeError, ValueError) as exc:
                print(f"GeneCode login startup failed ({type(exc).__name__}). Check the connector or reinstall.")
                return 1
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--configure", type=Path, nargs=2, metavar=("PROJECT", "WORKBUDDY_HOME"))
    mode.add_argument("--login", action="store_true", help="Start the installed local service at sign-in.")
    parser.add_argument("--no-autostart", action="store_true", help="Remove the managed Startup shortcut.")
    opt = parser.parse_args()
    if sys.platform != "win32":
        parser.error("Use the GeneCode Windows runtime.")
    if opt.no_autostart and not opt.configure:
        parser.error("Use --no-autostart with --configure.")
    if opt.login:
        return login()
    try:
        if opt.configure:
            configure(*opt.configure, autostart=not opt.no_autostart)
        else:
            start()
    except (KeyError, AttributeError, TypeError, json.JSONDecodeError):
        parser.error("Unexpected WorkBuddy settings. Review mcp.json and the launcher paths.")
    except (OSError, RuntimeError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    sys.exit(main())
