"""GeneCode desktop installer. Run from the unpacked install ZIP, without sudo."""
from __future__ import annotations

import argparse
import hashlib
import os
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--client", choices=["codex", "deepseek", "workbuddy"], required=True)
    parser.add_argument("--project", type=Path, default=Path.home() / "Projects" / "GeneCode")
    parser.add_argument("--experimental-windows", action="store_true",
                        help="Opt in to native Windows testing for Codex Desktop or DeepSeek Harness.")
    parser.add_argument("--install", action="store_true", help="Apply the plan. Without this flag nothing is written.")
    opt = parser.parse_args()
    if sys.platform not in ("darwin", "linux", "win32") or (opt.client == "workbuddy" and sys.platform != "darwin"):
        parser.error("Choose macOS, Linux or native Windows. The WorkBuddy login service requires macOS.")
    if sys.platform == "win32":
        print("Experimental native Windows support. Desktop panel and draft insertion require a manual check.")
        if opt.install and not opt.experimental_windows:
            parser.error("To test on Windows, preview first and explicitly add --experimental-windows to --install.")
    elif opt.experimental_windows:
        parser.error("For Windows, use native Windows Python outside WSL.")
    if sys.version_info < (3, 9):
        parser.error("Run with Python 3.11+ or use uv with Python 3.12.")
    root = Path(__file__).resolve().parent
    wheels = list(root.glob("genecode_mcp-*-py3-none-any.whl"))
    if len(wheels) != 1:
        parser.error("Run this script inside the unpacked GeneCode install ZIP with its single wheel.")
    wheel = wheels[0]
    digest = hashlib.sha256(wheel.read_bytes()).hexdigest()
    if (root / "SHA256SUMS").read_text().splitlines().count(f"{digest}  {wheel.name}") != 1:
        parser.error("Incorrect wheel checksum. Download a fresh kit from the official release.")
    version = wheel.name.split("-")[1]
    home = Path.home()
    base = home / ".local" / "share" / "genecode"
    project = opt.project.expanduser().resolve()
    data = base / "paired"
    runtime = base / "runtimes" / version
    if project == home.resolve() or project.parent == project or base.resolve().is_relative_to(project) or project.is_relative_to(base.resolve()):
        parser.error("Choose a dedicated project directory separate from the private installation.")
    if project.exists() and not project.is_dir():
        parser.error("Project is not a directory.")
    client = opt.client
    if client == "codex":
        target = Path(os.environ.get("CODEX_HOME") or home / ".codex") / "config.toml"
        command = ["genecode_mcp.pair", "--client", "codex", "--codex-app"]
    elif client == "deepseek":
        target = Path(os.environ.get("DSH_HOME") or home / ".dsh") / "profiles/desktop/cordis.patch.yml"
        command = ["genecode_mcp.pair", "--client", "deepseek"]
    else:
        target = Path(os.environ.get("WORKBUDDY_HOME") or home / ".workbuddy") / "mcp.json"
        command = ["genecode_mcp.workbuddy_macos"]
        print("WorkBuddy also adds a local skill and an authenticated macOS login service.")
    print(f"GeneCode {version} / {client}\nClient settings {target}\nProject {project}\nPrivate data {data}\nRuntime {runtime}", flush=True)
    if not opt.install:
        print("Preview only. Add --install to create a private environment, install Python dependencies and configure this client.")
        return
    os.umask(0o077)
    python = prepare(runtime, wheel, digest)
    run(python, "-I", "-m", "genecode_mcp.doctor", client, version, timeout=60)
    run(python, "-I", "-m", *command, "--project", project, "--data-dir", data, "--install")
    print(f"Configured {client}. Restart it, approve access if prompted and check the right panel in a new chat.")


if __name__ == "__main__":
    main()
