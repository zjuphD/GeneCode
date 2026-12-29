"""Create the shareable install kit from a single locally built wheel."""
import hashlib
import io
from pathlib import Path
import sys
from zipfile import ZipFile, ZIP_DEFLATED


def build(wheel: Path) -> Path:
    if not wheel.match("genecode_mcp-*-py3-none-any.whl"):
        raise ValueError("Pass the GeneCode wheel built from this checkout.")
    version = wheel.name.split("-")[1]
    files = {
        wheel.name: wheel.read_bytes(),
        "install.py": Path(__file__).with_name("install.py").read_bytes(),
        "INSTALL.md": (Path(__file__).resolve().parents[1] / "docs" / "install.md").read_bytes(),
    }
    with ZipFile(io.BytesIO(files[wheel.name])) as pkg:
        for name in ("doctor.py", "ui_dist/app.html", "dsh_panel/client.js", "workbuddy_macos.py"):
            if not pkg.read("genecode_mcp/" + name):
                raise ValueError("Incomplete wheel")
    files["SHA256SUMS"] = "".join(f"{hashlib.sha256(b).hexdigest()}  {name}\n" for name, b in files.items()).encode()
    kit = wheel.parent / f"GeneCode-MCP-{version}-install.zip"
    with ZipFile(kit, "w", compression=ZIP_DEFLATED) as z:
        for name, content in files.items():
            z.writestr(f"GeneCode-MCP-{version}/{name}", content)
    print(hashlib.sha256(kit.read_bytes()).hexdigest(), kit.name)
    return kit


if __name__ == "__main__":
    build(Path(sys.argv[1]))
