"""Exercise the actual install ZIP in a disposable profile. No real desktop is started."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import tomllib
import zipfile


def main(archive: Path, checksum: Path | None = None) -> None:
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if checksum:
        assert checksum.read_text(encoding="utf-8").splitlines().count(f"{digest}  {archive.name}") == 1
    print("Testing", sys.platform, archive.name, digest, flush=True)
    with TemporaryDirectory(prefix="gc-") as directory:
        tmp = Path(directory)
        home = tmp / "new user"
        home.mkdir()
        env = {k: v for k, v in os.environ.items()
               if not k.startswith(("GENECODE_", "PRIMER_")) and k not in
               ("CODEX_HOME", "DSH_HOME", "WORKBUDDY_HOME", "VIRTUAL_ENV", "PYTHONPATH", "GH_TOKEN", "GITHUB_TOKEN")}
        env.update(HOME=str(home), USERPROFILE=str(home))
        expected = {"install.py", "INSTALL.md", "SHA256SUMS"}
        with zipfile.ZipFile(archive) as z:
            members = z.namelist()
            assert len(members) == 4 and all(
                len(p.split("/")) == 2 and p.split("/")[0].startswith("GeneCode-MCP-")
                and "\\" not in p and ":" not in p and Path(p).name not in (".", "..") for p in members)
            assert expected < {Path(p).name for p in members}
            z.extractall(tmp)
        kit, = tmp.glob("GeneCode-MCP-*")
        sums = (kit / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
        for file in kit.iterdir():
            if file.name != "SHA256SUMS":
                assert f"{hashlib.sha256(file.read_bytes()).hexdigest()}  {file.name}" in sums

        def run(client, *, apply=False, opt_in=True, failure=False):
            args = [sys.executable, "-I", "install.py", "--client", client]
            if apply:
                args.append("--install")
                if sys.platform == "win32" and opt_in:
                    args.append("--experimental-windows")
            result = subprocess.run(args, cwd=kit, env=env, timeout=300)
            assert (result.returncode != 0) == failure, (args, result.returncode)

        codex = home / ".codex" / "config.toml"
        dsh = home / ".dsh" / "profiles" / "desktop" / "cordis.patch.yml"
        state = home / ".local" / "share" / "genecode" / "paired"
        run("codex")
        if sys.platform == "win32":
            run("codex", apply=True, opt_in=False, failure=True)
        if sys.platform != "darwin":
            run("workbuddy", failure=True)
        assert not any(home.iterdir()), "Preview wrote into the empty profile"
        codex.parent.mkdir()
        old = '[mcp_servers.other]\ncommand = "keep-this"\n'
        codex.write_text(old, encoding="utf-8")
        run("codex", apply=True)
        tbl = tomllib.loads(codex.read_text(encoding="utf-8"))["mcp_servers"]
        assert tbl["other"]["command"] == "keep-this"
        entry = tbl["genecode"]
        assert "--codex-app" in entry["args"] and Path(entry["command"]).is_file()
        assert not (codex.parent / "hooks.json").exists() and not (home / ".dsh").exists()
        backup, = state.glob("config-backup-*")
        saved = json.loads((backup / "restore.json").read_text(encoding="utf-8"))[str(codex)]
        assert (backup / saved).read_text(encoding="utf-8") == old
        before = codex.read_bytes()
        run("codex", apply=True)
        assert before == codex.read_bytes() and len(list(state.glob("config-backup-*"))) == 1
        run("deepseek")
        assert not dsh.exists()
        run("deepseek", apply=True)
        harness = dsh.read_text(encoding="utf-8")
        assert harness.count("id: mcp-genecode") == harness.count("id: genecode-panel") == 1
        assert "genecode-selection" not in harness and not (dsh.parent.parent / "headless").exists()
        run("deepseek", apply=True)
        assert harness == dsh.read_text(encoding="utf-8") and before == codex.read_bytes()
        assert len(list(state.glob("config-backup-*"))) == 2
        if sys.platform == "darwin":
            run("workbuddy")
            assert not (home / ".workbuddy").exists()
            wheel, = kit.glob("genecode_mcp-*.whl")
            subprocess.run([entry["command"], "-I", "-m", "genecode_mcp.doctor", "workbuddy",
                            wheel.name.split("-")[1]], check=True, env=env, cwd=kit, timeout=60)
        print("PASS: ZIP, previews, backups, isolated profiles, repeat installs and MCP resources. No desktop GUI.")


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:]))
