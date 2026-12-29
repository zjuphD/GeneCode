"""Install only the Windows WorkBuddy add-on for the published 0.2.6 wheel."""
import argparse
import hashlib
import os
from pathlib import Path
import runpy
import subprocess
import sys

VERSION = "0.2.6"
WHEEL_SHA = "d60835e7b808227f1097a673201872f35a340de27144c52f4b2134e9a8cf2a48"
SETUP_SHA = "19b6aa798e658b31af7a81f019f3640566a003853c01cec8320a7054cec273d5"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, default=Path.home() / "Projects" / "GeneCode")
    parser.add_argument("--install", action="store_true", help="Apply the preview. No login item is added.")
    args = parser.parse_args()
    if sys.platform != "win32" or sys.version_info < (3, 11):
        parser.error("Use native Windows Python 3.11 or newer.")
    kit = Path(__file__).resolve().parent
    wheel = kit / f"genecode_mcp-{VERSION}-py3-none-any.whl"
    setup = kit / "_runtime.py"
    for path, expected in ((wheel, WHEEL_SHA), (setup, SETUP_SHA)):
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            parser.error(f"Missing or incorrect {path.name}. Extract the complete Windows supplement.")
    base = Path.home() / ".local" / "share" / "genecode"
    runtime = base / "runtimes" / VERSION
    launcher = base / f"workbuddy-windows-{VERSION}"
    project = args.project.expanduser().resolve()
    wb = Path(os.environ.get("WORKBUDDY_HOME") or Path.home() / ".workbuddy").expanduser().resolve()
    if (project == Path.home().resolve() or project.parent == project
            or project.is_relative_to(base.resolve()) or base.resolve().is_relative_to(project)
            or wb.is_relative_to(project) or project.is_relative_to(wb)
            or (project.exists() and not project.is_dir())):
        parser.error("Choose a dedicated project separate from private data and WorkBuddy settings.")
    print(f"WorkBuddy settings {wb / 'mcp.json'}\nProject {project}\nPrivate data {base / 'paired'}"
          f"\nRuntime {runtime}\nManual launcher {launcher / 'Start-WorkBuddy-GeneCode.cmd'}", flush=True)
    if not args.install:
        print("Preview only. Add --install to install dependencies, pair WorkBuddy and copy the launcher.")
        return
    # Reuse the exact runtime preparation code and marker from the published kit.
    prepare = runpy.run_path(str(setup))["prepare"]
    python = prepare(runtime, wheel, WHEEL_SHA)
    command = [python, "-I", "-X", "utf8"]
    subprocess.run([*command, "-m", "genecode_mcp.doctor", "workbuddy", VERSION], check=True, timeout=60)
    subprocess.run([*command, kit / "workbuddy_http.py", "--configure", project, wb], check=True)
    print(f"Run {launcher / 'Start-WorkBuddy-GeneCode.cmd'}, restart WorkBuddy and review genecode in Custom Connectors.")


if __name__ == "__main__":
    main()
