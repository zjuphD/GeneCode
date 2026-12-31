"""GeneCode desktop installer. Run from the unpacked install ZIP, without sudo."""
from __future__ import annotations

import argparse
import hashlib
import os
import platform
from pathlib import Path
import shutil
import subprocess
import sys


def run(*command, **kw):
    subprocess.run([str(v) for v in command], check=True, **kw)


def prepare(runtime: Path, wheel: Path, digest: str) -> Path:
    python = runtime / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    marker = runtime / ".genecode-wheel"
    if runtime.is_symlink():
        raise SystemExit("Refusing a symlink for the private Python environment.")
    if runtime.exists():
        if not marker.is_file() or marker.read_text().strip() != digest or not python.is_file():
            raise SystemExit(f"Environment already exists but is not this release. Review {runtime}")
        return python

    # Prefer native Windows Python when present. This also avoids an accidental WSL environment.
    uv = None if os.name == "nt" and sys.version_info >= (3, 11) else shutil.which("uv")
    if not uv and sys.version_info < (3, 11):
        raise SystemExit("Python 3.11+ or uv is required. No client settings were changed.")
    runtime.mkdir(parents=True, mode=0o700)
    try:
        if uv:
            run(uv, "venv", "--no-project", "--python", "3.12", runtime)
            run(uv, "pip", "install", "--python", python, wheel)
        else:
            run(sys.executable, "-I", "-m", "venv", runtime)
            run(python, "-I", "-m", "pip", "install", "--disable-pip-version-check", wheel)
        marker.write_text(digest + "\n")
    except BaseException:
        # Only remove the directory this invocation just created.
        shutil.rmtree(runtime, ignore_errors=True)
        raise
    return python


# The bootstrapper runs before installing any dependencies. Keep detection local and read-only.
CLIENTS = {"codex": "CODEX_HOME", "deepseek": "DSH_HOME", "workbuddy": "WORKBUDDY_HOME"}
SYSTEMS = {"darwin": "macOS", "linux": "Linux", "win32": "Windows"}
NAMES = {"codex": "Codex", "deepseek": "DeepSeek Harness", "workbuddy": "WorkBuddy"}
SESSION = {
    "codex": ("CODEX_THREAD_ID", "CODEX_SESSION_ID", "CODEX_APP_RUNTIME_CLI_PATH"),
    "deepseek": ("DSH_SESSION_ID", "DSH_THREAD_ID", "DSH_TASK_ID"),
    "workbuddy": ("WORKBUDDY_SESSION_ID", "WORKBUDDY_TASK_ID", "WORKBUDDY_THREAD_ID"),
}


def client_home(name):
    key = CLIENTS[name]
    return Path(os.environ.get(key) or Path.home() / ("." + key[:-5].lower())).expanduser()


def host_program(command):
    # Match only executable names or app bundles, never substrings in command arguments.
    path = command.strip().lower().replace("\\", "/")
    exe = path.rsplit("/", 1)[-1].removesuffix(".exe")
    for key, name in NAMES.items():
        if exe == name.lower() or "/" + name.lower() + ".app/contents/" in path:
            return key
    return {"dsh": "deepseek", "deepseek-harness": "deepseek"}.get(exe)


def parent_client():
    """Find the nearest supported host of this installer, ignoring unrelated running apps."""
    pid = os.getppid()
    try:
        if sys.platform == "win32":
            # Query just our parent chain. Never read command lines or other processes' environments.
            ps = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
            script = ("$n=" + str(pid) + ";for($i=0;$i -lt 10 -and $n -gt 0;$i++){"
                      "$p=Get-CimInstance Win32_Process -Filter ('ProcessId='+$n) -ErrorAction Stop;"
                      "if(!$p){break};$p.Name;$n=$p.ParentProcessId}")
            names = subprocess.check_output([ps, "-NoProfile", "-NonInteractive", "-Command", script],
                                            timeout=5, stderr=subprocess.DEVNULL, text=True, errors="replace")
            for name in names.splitlines():
                if client := host_program(name):
                    return client
        else:
            for _ in range(10):
                if pid < 2:
                    break
                row = subprocess.check_output(["/bin/ps", "-p", str(pid), "-o", "ppid=,comm="],
                                              timeout=1, stderr=subprocess.DEVNULL, text=True, errors="replace")
                parent, program = row.strip().split(None, 1)
                if client := host_program(program):
                    return client
                pid = int(parent)
    except (KeyError, OSError, subprocess.SubprocessError, ValueError):
        pass  # A sandbox may not allow reading the caller's process name.
    return None


def installed(name):
    home = client_home(name)
    if home.is_dir() or os.environ.get(CLIENTS[name]):
        return True
    label = NAMES[name]
    if sys.platform == "darwin":
        return any((d / (label + ".app")).is_dir() for d in
                   (Path("/Applications"), Path.home() / "Applications"))
    if sys.platform == "win32":
        for key, child in (("APPDATA", ""), ("LOCALAPPDATA", "Programs"), ("ProgramFiles", "")):
            if os.environ.get(key) and (Path(os.environ[key]) / child / label).is_dir():
                return True
    if sys.platform == "linux":
        return any((d / (label.lower().replace(" ", "-") + ".desktop")).is_file() for d in
                   (Path.home() / ".local/share/applications", Path("/usr/share/applications")))
    return False


def detect_client():
    sessions = [c for c, markers in SESSION.items() if any(os.environ.get(k) for k in markers)]
    if len(sessions) == 1:
        return sessions[0], "current session"
    host = parent_client()
    if host and (not sessions or host in sessions):
        return host, "calling application"
    found = sessions or [c for c in CLIENTS if installed(c)]
    if len(found) == 1:
        return found[0], "detected profile or app"
    reason = ("Multiple clients detected: " + ", ".join(found)) if found else "No supported client detected"
    raise ValueError(reason + ". No changes made. Select one with --client codex, --client deepseek or --client workbuddy.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--client", choices=["auto", *CLIENTS, "dsh"], default="auto", type=str.lower,
                        help="Default: detect this session, its parent app or the only installed client.")
    parser.add_argument("--project", type=Path, default=Path.home() / "Projects" / "GeneCode")
    parser.add_argument("--experimental-windows", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--install", action="store_true", help="Apply the plan. Without this flag nothing is written.")
    parser.add_argument("--no-autostart", action="store_true",
                        help="Windows WorkBuddy only: do not add, or remove, GeneCode's login shortcut.")
    opt = parser.parse_args()
    if sys.platform not in SYSTEMS:
        parser.error("Use macOS, Linux or native Windows Python.")
    if (opt.experimental_windows and sys.platform != "win32") or (
        sys.platform == "linux" and ("microsoft" in platform.release().lower() or os.environ.get("WSL_INTEROP"))
    ):
        parser.error("For Windows desktop clients run native Windows Python outside WSL.")
    if sys.version_info < (3, 9) or (sys.platform == "win32" and sys.version_info < (3, 11)):
        parser.error("Run with Python 3.11+ or use uv with Python 3.12.")
    client = "deepseek" if opt.client == "dsh" else opt.client
    reason = "explicit --client"
    if client == "auto":
        try:
            client, reason = detect_client()
        except ValueError as exc:
            parser.error(str(exc))
    if client == "workbuddy" and sys.platform == "linux":
        parser.error("WorkBuddy requires Windows or macOS. No changes made.")
    if opt.no_autostart and (client != "workbuddy" or sys.platform != "win32"):
        parser.error("--no-autostart is only available for WorkBuddy on Windows.")
    root = Path(__file__).resolve().parent
    wheels = list(root.glob("genecode_mcp-*-py3-none-any.whl"))
    if len(wheels) != 1:
        parser.error("Run this script inside the unpacked GeneCode install ZIP with its single wheel.")
    wheel = wheels[0]
    digest = hashlib.sha256(wheel.read_bytes()).hexdigest()
    checks = (root / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
    for item in (wheel, root / "install.py", root / "INSTALL.md", root / "INSTALL-PROMPT.txt"):
        if item.is_symlink() or not item.is_file() or checks.count(
                f"{hashlib.sha256(item.read_bytes()).hexdigest()}  {item.name}") != 1:
            parser.error(f"Incorrect checksum for {item.name}. Download a fresh kit from the official release.")
    version = wheel.name.split("-")[1]
    home = Path.home()
    base = home / ".local" / "share" / "genecode"
    project = opt.project.expanduser().resolve()
    data = base / "paired"
    runtime = base / "runtimes" / version
    profile = client_home(client).resolve()
    private = [base.resolve(), *(client_home(name).resolve() for name in CLIENTS)]
    if project == home.resolve() or project.parent == project or any(
            d.is_relative_to(project) or project.is_relative_to(d) for d in private):
        parser.error("Choose a dedicated project directory separate from private data and client settings.")
    if project.exists() and not project.is_dir():
        parser.error("Project is not a directory.")
    if client == "codex":
        target = profile / "config.toml"
        command = ["genecode_mcp.pair", "--client", "codex", "--codex-app"]
    elif client == "deepseek":
        target = profile / "profiles/desktop/cordis.patch.yml"
        command = ["genecode_mcp.pair", "--client", "deepseek"]
    else:
        target = profile / "mcp.json"
        command = ["genecode_mcp.workbuddy_macos"]
    print(f"GeneCode {version} / {SYSTEMS[sys.platform]} / {NAMES[client]} ({reason})\n"
          f"Client settings {target}\nProject {project}\nPrivate data {data}\nRuntime {runtime}", flush=True)
    if client == "workbuddy":
        if sys.platform == "win32":
            launcher = base / f"workbuddy-windows-{version}" / "Start-WorkBuddy-GeneCode.cmd"
            action = "Remove" if opt.no_autostart else "Enable"
            print(f"{action} current-user login startup: shell:startup / GeneCode for WorkBuddy.lnk"
                  f"\nManual recovery launcher: {launcher}", flush=True)
        else:
            print("WorkBuddy adds a local skill and an authenticated macOS login service.", flush=True)
    if not opt.install:
        print("Preview only. Add --install to create a private environment, install Python dependencies and configure this client.")
        return
    os.umask(0o077)
    python = prepare(runtime, wheel, digest)
    module = [python, "-I", "-X", "utf8", "-m"]
    run(*module, "genecode_mcp.doctor", client, version, timeout=60)
    if client == "workbuddy" and sys.platform == "win32":
        flags = ["--no-autostart"] if opt.no_autostart else []
        # The Windows launcher reports whether it actually started this build.
        # Do not follow its pending-upgrade warning with a blanket success message.
        result = subprocess.run([*module, "genecode_mcp.workbuddy_windows", "--configure", project, profile, *flags])
        if result.returncode:
            raise SystemExit(result.returncode)
        return
    run(*module, *command, "--project", project, "--data-dir", data, "--install",
        env={**os.environ, CLIENTS[client]: str(profile)})
    print(f"Configured {NAMES[client]}. Restart it, approve access if prompted and check the right panel in a new chat.")


if __name__ == "__main__":
    main()
