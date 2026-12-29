"""Exercise the unified installer and WorkBuddy with an isolated Windows profile and real .cmd."""
from contextlib import closing, contextmanager
import hashlib
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit
import uuid
import zipfile

import win32api
import win32con
import win32event
import win32job
import win32process

CMD = "Start-WorkBuddy-GeneCode.cmd"


@contextmanager
def test_service(launcher, env, setup=None):
    # Keep only this test's launcher and all its descendants in a disposable job.
    with closing(win32job.CreateJobObject(None, "gc-wb-" + uuid.uuid4().hex)) as job:
        flags = win32job.JobObjectExtendedLimitInformation
        info = win32job.QueryInformationJobObject(job, flags)
        info["BasicLimitInformation"]["LimitFlags"] |= win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        win32job.SetInformationJobObject(job, flags, info)
        executable = sys.executable if setup else os.environ["COMSPEC"]
        cmdline = subprocess.list2cmdline(setup) if setup else f"cmd.exe /d /c {CMD}"
        process, thread, _, _ = win32process.CreateProcess(
            executable, cmdline, None, None, False,
            win32con.CREATE_SUSPENDED | subprocess.CREATE_NO_WINDOW | win32con.CREATE_UNICODE_ENVIRONMENT,
            env, str(launcher), win32process.STARTUPINFO())
        with closing(process), closing(thread):
            try:
                win32job.AssignProcessToJobObject(job, process)
            except Exception:
                win32api.TerminateProcess(process, 1)
                raise
            win32process.ResumeThread(thread)
            assert win32event.WaitForSingleObject(process, 300000 if setup else 45000) == 0
            assert win32process.GetExitCodeProcess(process) == 0, "Unable to start WorkBuddy service"
        try:
            yield
        finally:
            # Termination is asynchronous. Wait for the server to release its SQLite handles.
            win32job.TerminateJobObject(job, 0)
            info_class = win32job.JobObjectBasicAccountingInformation
            for _ in range(200):
                if win32job.QueryInformationJobObject(job, info_class)["ActiveProcesses"] == 0:
                    break
                time.sleep(0.05)
            else:
                raise TimeoutError("The test service did not stop.")


@contextmanager
def isolated_profile():
    tmp = tempfile.TemporaryDirectory(prefix="gc-wb-")
    try:
        yield Path(tmp.name)
    finally:
        # Even after the job exits, Windows may briefly lock a mapped SQLite file.
        for attempt in range(51):
            try:
                tmp.cleanup()
                break
            except PermissionError as exc:
                if exc.winerror not in (5, 32) or attempt == 50:
                    raise
                time.sleep(0.1)


def check(archive):
    with isolated_profile() as tmp:
        home = tmp / "新用户 (QA)!"
        wb = home / "custom WorkBuddy"
        wb.mkdir(parents=True)
        project = home / "shared project"
        env = {k: v for k, v in os.environ.items()
               if not k.startswith(("GENECODE_", "CODEX_", "DSH_", "WORKBUDDY_")) and k not in
               {"CODEX_HOME", "DSH_HOME", "VIRTUAL_ENV", "PYTHONPATH", "GH_TOKEN", "GITHUB_TOKEN"}}
        env.update(HOME=str(home), USERPROFILE=str(home), WORKBUDDY_HOME=str(wb), WORKBUDDY_SESSION_ID="install-test", GENECODE_NO_PAUSE="1")
        root = archive.stem.removesuffix("-install")
        version = root.removeprefix("GeneCode-MCP-")
        with zipfile.ZipFile(archive) as z:
            names = {"install.py", "INSTALL.md", "INSTALL-PROMPT.txt", "SHA256SUMS",
                     f"genecode_mcp-{version}-py3-none-any.whl"}
            assert len(z.namelist()) == len(names)
            assert set(z.namelist()) == {f"{root}/{name}" for name in names}
            z.extractall(tmp)
        kit = tmp / root
        sums = (kit / "SHA256SUMS").read_text(encoding="ascii").splitlines()
        for name in names - {"SHA256SUMS"}:
            assert f"{hashlib.sha256((kit / name).read_bytes()).hexdigest()}  {name}" in sums

        command = [sys.executable, "-I", "-X", "utf8", "install.py", "--project", str(project)]
        def setup(*args):
            subprocess.run([*command, *args], check=True, env=env, cwd=kit, timeout=300)

        config = wb / "mcp.json"
        existing = {"mcpServers": {"other": {"command": "keep"}}}
        config.write_text(json.dumps(existing), encoding="utf-8")
        base = home / ".local/share/genecode"
        state = base / "paired"
        setup()
        assert not base.exists() and not project.exists() and json.loads(config.read_text()) == existing
        with test_service(kit, env, setup=[*command, "--install"]):
            running = json.loads(config.read_text(encoding="utf-8"))["mcpServers"]["genecode"]
            first = urlsplit(running["url"])
            assert first.hostname == "127.0.0.1"
            with closing(http.client.HTTPConnection("127.0.0.1", first.port, timeout=5)) as conn:
                conn.request("GET", "/mcp")
                assert conn.getresponse().status == 401, "Service was not started by install.py"
            before = config.read_bytes()
            setup("--client", "workbuddy", "--install")
        backup, = state.glob("config-backup-*")
        # The installer expands 8.3 names such as RUNNER~1 in the Windows temp path.
        manifest = json.loads((backup / "restore.json").read_text(encoding="utf-8"))
        saved = manifest[str(config.resolve())]
        assert json.loads((backup / saved).read_text(encoding="utf-8")) == existing
        assert config.read_bytes() == before and len(list(state.glob("config-backup-*"))) == 1
        assert not any((home / name).exists() for name in (".codex", ".dsh", ".workbuddy"))
        current = json.loads(before)
        entry = current["mcpServers"].pop("genecode")
        assert current == existing and entry["genecodeManaged"] is True
        url = urlsplit(entry["url"])
        assert url.hostname == "127.0.0.1" and url.path == "/mcp" and url.port >= 1024
        token = (state / "workbuddy-mcp.token").read_text(encoding="ascii").strip()
        assert entry["headers"]["Authorization"] == "Bearer " + token
        launcher = base / f"workbuddy-windows-{version}"
        assert "genecode_mcp.workbuddy_windows" in (launcher / CMD).read_text(encoding="ascii")
        assert version in (launcher / CMD).read_text(encoding="ascii")
        assert all(token.encode() not in path.read_bytes() for path in launcher.iterdir())

        def rpc(method, params, auth=True):
            with closing(http.client.HTTPConnection("127.0.0.1", url.port, timeout=8)) as conn:
                conn.request("POST", "/mcp", json.dumps({"jsonrpc": "2.0", "id": 1,
                             "method": method, "params": params}), headers={
                                 "Content-Type": "application/json", "Accept": "application/json, text/event-stream",
                                 **(entry["headers"] if auth else {})})
                resp = conn.getresponse()
                if not auth:
                    return resp.status
                assert resp.status == 200
                return json.loads(resp.read())["result"]

        def tool(name, **kwargs):
            return rpc("tools/call", {"name": name, "arguments": kwargs})["structuredContent"]

        def refuse():
            result = subprocess.run([os.environ["COMSPEC"], "/d", "/c", CMD],
                                    cwd=launcher, env=env, timeout=30, capture_output=True)
            assert result.returncode and token.encode() not in result.stdout + result.stderr
            return result.stdout + result.stderr

        invalid = json.loads(before)
        item = invalid["mcpServers"]["genecode"]
        item["url"] = "https://example.invalid/mcp"
        config.write_text(json.dumps(invalid), encoding="utf-8")
        assert b"loopback" in refuse()
        item["url"] = entry["url"]
        item["headers"]["Authorization"] = "Bearer invalid"
        config.write_text(json.dumps(invalid), encoding="utf-8")
        assert b"do not match" in refuse()
        config.write_bytes(before)
        with test_service(launcher, env):
            assert rpc("tools/list", {}, False) == 401
            tools = rpc("tools/list", {})["tools"]
            assert len(tools) == 20
            meta = next(t["_meta"] for t in tools if t["name"] == "genecode_open")
            assert meta["workbuddy"]["ui"]["launchSurface"] == "panel"
            html = rpc("resources/read", {"uri": meta["ui"]["resourceUri"]})["contents"][0]["text"]
            assert "__GENECODE_MCP_APP__=true" in html
            assert b"No new process started" in refuse()
            doc = tool("genecode_open", sequence="N" * 120)
            ref = tool("app_pin_selection", doc_id=doc["docId"], base_hash=doc["baseHash"],
                       selection={"start": 35, "end": 49})["reference"]
            assert ref["length"] == 14 and not ref["stale"]
            assert tool("genecode_read_state", reference_id=ref["referenceId"])["reference"] == ref
    print("PASS unified WorkBuddy ZIP on Windows: auto, first start, reinstall, backups, .cmd restart, auth, UI and 14 bp.")


if __name__ == "__main__":
    check(Path(sys.argv[1]).resolve())
