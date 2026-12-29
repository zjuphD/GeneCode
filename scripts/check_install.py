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
               if not k.startswith(("GENECODE_", "PRIMER_", "WORKBUDDY_", "DSH_", "CODEX_")) and k not in
               ("CODEX_HOME", "DSH_HOME", "WORKBUDDY_HOME", "VIRTUAL_ENV", "PYTHONPATH", "GH_TOKEN", "GITHUB_TOKEN")}
        env.update(HOME=str(home), USERPROFILE=str(home))
        expected = {"install.py", "INSTALL.md", "INSTALL-PROMPT.txt", "SHA256SUMS"}
        with zipfile.ZipFile(archive) as z:
            members = z.namelist()
            assert len(members) == 5 and all(
                len(p.split("/")) == 2 and p.split("/")[0].startswith("GeneCode-MCP-")
                and "\\" not in p and ":" not in p and Path(p).name not in (".", "..") for p in members)
            assert expected < {Path(p).name for p in members}
            z.extractall(tmp)
        kit, = tmp.glob("GeneCode-MCP-*")
        sums = (kit / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
        for file in kit.iterdir():
            if file.name != "SHA256SUMS":
                assert f"{hashlib.sha256(file.read_bytes()).hexdigest()}  {file.name}" in sums

        prompt = (kit / "INSTALL-PROMPT.txt").read_bytes()
        assert prompt in (kit / "INSTALL.md").read_bytes()
        if checksum:
            assert prompt == (checksum.parent / "INSTALL-PROMPT.txt").read_bytes()

        def run(client, *, apply=False, failure=False, session=None):
            args = [sys.executable, "-I", "-X", "utf8", "install.py"]
            if client:
                args.extend(["--client", client])
            context = env.copy()
            if session:
                context[session + "_SESSION_ID"] = "installer-test"
            if apply:
                args.append("--install")
            result = subprocess.run(args, cwd=kit, env=context, timeout=300)
            assert (result.returncode != 0) == failure, (args, result.returncode)

        codex = home / ".codex" / "config.toml"
        dsh = home / ".dsh" / "profiles" / "desktop" / "cordis.patch.yml"
        state = home / ".local" / "share" / "genecode" / "paired"
        run("codex")
        if sys.platform == "linux":
            run(None, session="WORKBUDDY", apply=True, failure=True)
        else:
            run(None, session="WORKBUDDY")
        # Tampered files must fail before creating a runtime or a client profile.
        (kit / "INSTALL-PROMPT.txt").write_bytes(prompt + b"changed")
        run(None, session="CODEX", apply=True, failure=True)
        (kit / "INSTALL-PROMPT.txt").write_bytes(prompt)
        assert not any(home.iterdir()), "Preview wrote into the empty profile"
        codex.parent.mkdir()
        old = '[mcp_servers.other]\ncommand = "keep-this"\n'
        codex.write_text(old, encoding="utf-8")
        run(None, session="CODEX", apply=True)
        tbl = tomllib.loads(codex.read_text(encoding="utf-8"))["mcp_servers"]
        assert tbl["other"]["command"] == "keep-this"
        entry = tbl["genecode"]
        assert "app_language" in entry["enabled_tools"]
        assert "--codex-app" in entry["args"] and Path(entry["command"]).is_file()
        assert not (codex.parent / "hooks.json").exists() and not (home / ".dsh").exists()
        backup, = state.glob("config-backup-*")
        saved = json.loads((backup / "restore.json").read_text(encoding="utf-8"))[str(codex.resolve())]
        assert (backup / saved).read_text(encoding="utf-8") == old
        before = codex.read_bytes()
        run("codex", apply=True)
        assert before == codex.read_bytes() and len(list(state.glob("config-backup-*"))) == 1
        run("deepseek")
        assert not dsh.exists()
        run(None, session="DSH", apply=True)
        harness = dsh.read_text(encoding="utf-8")
        assert harness.count("id: mcp-genecode") == harness.count("id: genecode-panel") == 1
        assert "genecode-selection" not in harness and not (dsh.parent.parent / "headless").exists()
        run("dsh", session="CODEX", apply=True)
        assert harness == dsh.read_text(encoding="utf-8") and before == codex.read_bytes()
        assert len(list(state.glob("config-backup-*"))) == 2
        if sys.platform == "darwin":
            run("workbuddy")
            assert not (home / ".workbuddy").exists()
            wheel, = kit.glob("genecode_mcp-*.whl")
            subprocess.run([entry["command"], "-I", "-m", "genecode_mcp.doctor", "workbuddy",
                            wheel.name.split("-")[1]], check=True, env=env, cwd=kit, timeout=60)
        print("PASS: unified ZIP, auto detection, explicit overrides, checksums, backups, repeat installs and MCP resources. No desktop GUI.")


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:]))
