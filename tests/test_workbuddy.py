"""WorkBuddy native MCP App and local configuration contracts."""
import asyncio
import json
import sys
from unittest.mock import patch

import pytest

from genecode_mcp.__main__ import main
from genecode_mcp.mcp_server import APP_URI, create_server
from genecode_mcp.pair import WORKBUDDY_TOKEN, install, load_http_token


def test_workbuddy_app_and_shared_quote(tmp_path, monkeypatch):
    monkeypatch.setenv("GENECODE_COMPANION_UI", "1")
    args = dict(trusted_roots=[tmp_path / "project"], data_dir=tmp_path / "data", shared=True)
    args["trusted_roots"][0].mkdir()
    with patch("genecode_mcp.companion_http.webbrowser.open") as browser:
        host, store = create_server(**args, panel="workbuddy", companion_ui=True)
        assert store.companion_server is None
        tools = {t.name: t.meta or {} for t in asyncio.run(host.list_tools())}
        assert sum(k.startswith("genecode_") for k in tools) == 7
        private = [meta for k, meta in tools.items() if k.startswith("app_")]
        assert "app_language" in tools
        assert len(private) == 14 and all(m["ui"]["visibility"] == ["app"] for m in private)
        assert tools["genecode_open"]["workbuddy"] == {"ui": {"launchSurface": "panel"}}
        assert tools["genecode_open"]["ui"]["resourceUri"] == APP_URI
        opened = asyncio.run(host.call_tool("genecode_open", {"sequence": "ACGT" * 100}))
        doc = opened.structured_content
        assert doc["panel"] == {"host": "workbuddy", "placement": "right", "resourceUri": APP_URI}
        assert "document" not in doc and "trustedRoots" not in doc and str(tmp_path) not in str(opened)
        assert "ACGTACGT" not in str(opened)
        target = dict(doc_id=doc["docId"], base_hash=doc["baseHash"])
        pin = asyncio.run(host.call_tool("app_pin_selection", dict(target, selection={"start": 10, "end": 29})))
        ref = pin.structured_content["reference"]
        assert ref["length"] == 19 and ref["active"] and not ref["stale"]
        current = asyncio.run(host.call_tool("app_get_document", {})).structured_content
        assert current["reference"] == ref and current["shared"]
        other, _ = create_server(**args, companion_ui=False)
        async def lookup():
            result = await other.call_tool("genecode_read_state", {"reference_id": ref["referenceId"]})
            return result.structured_content
        assert asyncio.run(lookup())["reference"] == ref
        asyncio.run(host.call_tool("app_clear_reference", {"reference_id": ref["referenceId"]}))
        assert asyncio.run(lookup())["error"] == "reference_unavailable"
        browser.assert_not_called()


def test_workbuddy_pairing_is_independent_and_private(tmp_path):
    proj, data, codex, dsh, wb = [tmp_path / p for p in ["project", "state", "codex", "dsh", "wb"]]
    wb.mkdir()
    config = wb / "mcp.json"
    existing = {"mcpServers": {"other": {"type": "stdio", "command": "other"}}, "unrelated": {"one": 1}}
    config.write_text(json.dumps(existing), encoding="utf-8")
    def setup(apply=True, port=None):
        return install(proj, data, codex, dsh, apply=apply, workbuddy=wb,
                       workbuddy_only=True, workbuddy_port=port)
    assert not setup(False, 45638) and not data.exists()
    backup = setup()
    manifest = json.loads((backup / "restore.json").read_text(encoding="utf-8"))
    assert json.loads((backup / manifest[str(config)]).read_text(encoding="utf-8")) == existing
    skill = wb / "skills" / "genecode" / "SKILL.md"
    assert "mcp__genecode__genecode_open" in skill.read_text(encoding="utf-8")
    skill.write_text("keep custom settings", encoding="utf-8")
    service = json.loads(config.read_text(encoding="utf-8"))["mcpServers"]["genecode"]
    assert service["command"] == sys.executable and service["args"][-2:] == ["--panel", "workbuddy"]
    assert "--open-browser" not in service["args"] and "--companion-ui" not in service["args"]
    assert setup() is None
    assert setup(port=45638)
    token_path = data / WORKBUDDY_TOKEN
    token = load_http_token(token_path)
    merged = json.loads(config.read_text(encoding="utf-8"))
    http = merged["mcpServers"].pop("genecode")
    assert merged == existing and http["url"] == "http://127.0.0.1:45638/mcp"
    assert http["headers"]["Authorization"] == "Bearer " + token
    assert "command" not in http and "args" not in http
    assert setup(port=45638) is None
    assert skill.read_text(encoding="utf-8") == "keep custom settings"
    assert not codex.exists() and not dsh.exists()
    if sys.platform != "win32":
        assert config.stat().st_mode & 0o777 == 0o600
        token_path.chmod(0o644)
        with pytest.raises(ValueError, match="private"):
            setup(port=45638)


def test_workbuddy_does_not_replace_unrelated_service(tmp_path):
    config = tmp_path / "mcp.json"
    original = '{"mcpServers":{"genecode":{"type":"http","url":"https://example.org"}}}'
    config.write_text(original, encoding="utf-8")
    with pytest.raises(ValueError, match="already named"):
        install(tmp_path / "project", tmp_path / "state", tmp_path / "a", tmp_path / "b",
                workbuddy=tmp_path, workbuddy_only=True, apply=True, workbuddy_port=34799)
    assert config.read_text(encoding="utf-8") == original and not (tmp_path / "state").exists()
    for flag in ("--open-browser", "--companion-ui"):
        with pytest.raises(SystemExit):
            main(["--panel", "workbuddy", flag])


def test_mac_login_item_config_is_scoped_to_workbuddy(tmp_path):
    from genecode_mcp.workbuddy_macos import launch_config, select_port

    data = tmp_path / "private"
    root = tmp_path / "project"
    cfg = launch_config(root, data, 48712)
    args = cfg["ProgramArguments"]
    assert args[args.index("--http-token-file") + 1] == str(data / WORKBUDDY_TOKEN)
    assert args[args.index("--panel") + 1] == "workbuddy"
    assert args[args.index("--root") + 1] == str(root)
    assert "--open-browser" not in args and "--allow-remote" not in args
    assert cfg["Umask"] == 0o077 and "EnvironmentVariables" not in cfg
    wb = tmp_path / "workbuddy"
    install(root, data, tmp_path / "c", tmp_path / "d", apply=True,
            workbuddy=wb, workbuddy_only=True, workbuddy_port=48712)
    assert select_port(wb, None) == 48712
    assert load_http_token(data / WORKBUDDY_TOKEN) not in str(cfg)


def test_local_workbuddy_http_requires_auth_and_keeps_state(tmp_path):
    from contextlib import closing
    import http.client
    import socket
    import subprocess
    import time

    project, data, wb = (tmp_path / d for d in ("project", "private", "workbuddy"))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    install(project, data, tmp_path / "a", tmp_path / "b", apply=True,
            workbuddy=wb, workbuddy_only=True, workbuddy_port=port)
    headers = json.loads((wb / "mcp.json").read_text(encoding="utf-8"))["mcpServers"]["genecode"]["headers"]
    from genecode_mcp.workbuddy_macos import launch_config

    def rpc(method, params, auth=True):
        with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=4)) as client:
            client.request("POST", "/mcp", json.dumps({
                "jsonrpc": "2.0", "id": 1, "method": method, "params": params,
            }), headers={"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
                         **(headers if auth else {})})
            response = client.getresponse()
            if not auth:
                return response.status
            assert response.status == 200
            return json.loads(response.read())["result"]

    proc = subprocess.Popen(launch_config(project, data, port)["ProgramArguments"])
    try:
        for _ in range(100):
            try:
                assert rpc("tools/list", {}, auth=False) == 401
                break
            except ConnectionRefusedError:
                assert proc.poll() is None
                time.sleep(0.05)
        else:
            pytest.fail("The local MCP service did not start.")
        tools = rpc("tools/list", {})["tools"]
        meta = next(t for t in tools if t["name"] == "genecode_open")["_meta"]
        assert meta["workbuddy"]["ui"]["launchSurface"] == "panel"
        def call(name, args):
            return rpc("tools/call", {"name": name, "arguments": args})["structuredContent"]
        doc = call("genecode_open", {"sequence": "ATCG" * 12})
        full = call("app_get_document", {})
        assert full["docId"] == doc["docId"]
        ref = call("app_pin_selection", {"doc_id": doc["docId"], "base_hash": doc["baseHash"],
                                         "selection": {"start": 9, "end": 22}})["reference"]
        assert ref["length"] == 13
        assert call("genecode_read_state", {"reference_id": ref["referenceId"]})["reference"] == ref
    finally:
        proc.terminate()
        proc.wait(timeout=10)
