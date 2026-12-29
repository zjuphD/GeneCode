"""Build a deterministic, separate Windows add-on from the original public 0.2.6 ZIP."""
import argparse
import hashlib
from pathlib import Path
import runpy
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "scripts" / "workbuddy-windows"
KIT_SHA = "1ea98ecd59fbdd8f2a1f89fd95a9b2ab52ff7037755f9d0f551196284e3488a1"
NAME = "GeneCode-MCP-0.2.6-WorkBuddy-Windows"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def build(kit, output):
    if digest(kit.read_bytes()) != KIT_SHA:
        raise ValueError("Expected the original GeneCode-MCP-0.2.6-install.zip from mcp-v0.2.6.")
    setup = runpy.run_path(str(SOURCE / "install_workbuddy.py"))
    wheel = "genecode_mcp-0.2.6-py3-none-any.whl"
    with ZipFile(kit) as z:
        files = {wheel: z.read("GeneCode-MCP-0.2.6/" + wheel),
                 "_runtime.py": z.read("GeneCode-MCP-0.2.6/install.py")}
    if digest(files[wheel]) != setup["WHEEL_SHA"] or digest(files["_runtime.py"]) != setup["SETUP_SHA"]:
        raise ValueError("Unexpected wheel or installer.")
    for name in ("install_workbuddy.py", "workbuddy_http.py", "Start-WorkBuddy-GeneCode.cmd"):
        body = (SOURCE / name).read_text(encoding="utf-8")
        files[name] = (body.replace("\n", "\r\n") if name.endswith(".cmd") else body).encode()
    files["README.md"] = (ROOT / "docs" / "windows-desktop.zh-CN.md").read_text(encoding="utf-8").encode()
    files["SHA256SUMS"] = "".join(f"{digest(data)}  {name}\n" for name, data in files.items()).encode()
    output.mkdir(parents=True, exist_ok=True)
    archive = output / (NAME + ".zip")
    # The wheel is already compressed. Fixed metadata and stored bytes give identical releases across OSes.
    with ZipFile(archive, "w") as z:
        for name, data in files.items():
            entry = ZipInfo(f"{NAME}/{name}")
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            z.writestr(entry, data)
    print(f"{digest(archive.read_bytes())}  {archive.name}")
    return archive


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original_zip", type=Path)
    parser.add_argument("--out", type=Path, default=Path("dist"))
    args = parser.parse_args()
    build(args.original_zip, args.out)
