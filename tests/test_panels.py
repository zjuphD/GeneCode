"""Desktop panel contracts, without starting a GUI or contacting a provider."""
import asyncio
import json
import subprocess
import sys
import tomllib
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

import pytest

from genecode_mcp.__main__ import main
from genecode_mcp.mcp_server import create_server
from genecode_mcp.pair import END, install


@pytest.mark.parametrize("host", ["codex", "deepseek"])
def test_open_and_focus_inside_host(tmp_path, host, monkeypatch, assert_private_launcher):
    monkeypatch.setenv("GENECODE_OPEN_BROWSER", "1")
    mcp, store = create_server(
        trusted_roots=[tmp_path], data_dir=tmp_path / "state", shared=True, panel=host
    )
    ui = store.companion_server
    try:
        with patch("genecode_mcp.companion_http.webbrowser.open") as browser:
            assert len(asyncio.run(mcp.list_tools())) == 7
            opened = asyncio.run(mcp.call_tool("genecode_open", {"sequence": "ACGT" * 35}))
            assert not opened.is_error
            focused = asyncio.run(mcp.call_tool("genecode_view", {
                "doc_id": opened.structured_content["docId"], "focus_start": 10, "focus_end": 31,
            }))
            assert not focused.is_error
            panel = opened.structured_content["panel"]
            assert focused.structured_content["panel"] == panel
            assert panel["host"] == host and panel["placement"] == "right"
            assert ui.token not in str(opened) + str(focused)
            browser.assert_not_called()
        if host == "deepseek":
            assert panel["tab"] == "genecode" and "launcherPath" not in panel
            assert not ui.launch_path.exists()
            return
        path = Path(panel["launcherPath"])
        assert_private_launcher(path)
        base, token = path.read_text(encoding="ascii").strip().split("/panel#t=")
        assert token == ui.token
        with urllib.request.urlopen(base + "/panel") as page:
            assert page.headers["X-Frame-Options"] == "DENY"
            shell = page.read().decode()
            assert token not in shell and "history.replaceState" in shell
        for suffix in ("/", "/app.html", "/app.html?t=" + token):
            with pytest.raises(urllib.error.HTTPError) as denied:
                urllib.request.urlopen(base + suffix)
            assert denied.value.code == 403
        request = urllib.request.Request(base + "/app.html", headers={"X-GeneCode-Token": token})
        with urllib.request.urlopen(request) as page:
            assert b"<!doctype html>" in page.read(100).lower()
    finally:
        ui.stop()
    assert not ui.launch_path.exists()


def test_launcher_collision_preserves_existing_file_and_allows_retry(tmp_path, assert_private_launcher):
    _, store = create_server(trusted_roots=[tmp_path], data_dir=tmp_path / "state", companion_ui=True)
    ui = store.companion_server
    original = ui.launch_path
    original.write_text("keep", encoding="ascii")
    if sys.platform == "win32":
        import pywintypes
        collision = pywintypes.error
    else:
        collision = FileExistsError
    try:
        with pytest.raises(collision):
            ui.start()
        assert original.read_text(encoding="ascii") == "keep"
        ui.launch_path = original.with_name("retry.url")
        ui.start()
        assert_private_launcher(ui.launch_path)
    finally:
        ui.stop()
    assert original.read_text(encoding="ascii") == "keep"
    assert not ui.launch_path.exists()


def test_panel_pipe_is_private_and_scoped(tmp_path):
    project = tmp_path / "project"
    project.mkdir()
    data = tmp_path / "cache"
    agent, store = create_server(trusted_roots=[project], data_dir=data, shared=True, panel="deepseek")
    doc = asyncio.run(agent.call_tool("genecode_open", {"sequence": "ATGC" * 50})).structured_content
    requests = [
        {"id": 1, "name": "genecode_open"},
        {"id": 2, "name": "app_get_document"},
        {"id": 3, "name": "app_pin_selection", "arguments": {
            "doc_id": doc["docId"], "base_hash": doc["baseHash"], "selection": {"start": 2, "end": 14},
        }},
        {"id": 4, "name": "app_poll_updates"},
    ]
    response = subprocess.run(
        [sys.executable, "-I", "-m", "genecode_mcp.panel", "--root", str(project), "--data-dir", str(data)],
        text=True, input="".join(json.dumps(x) + "\n" for x in requests), capture_output=True,
        timeout=15, check=True,
    )
    rows = [json.loads(line) for line in response.stdout.splitlines()]
    assert [r["id"] for r in rows] == [1, 2, 3, 4]
    assert rows[0]["result"]["isError"]
    assert rows[1]["result"]["structuredContent"]["docId"] == doc["docId"]
    ref = rows[2]["result"]["structuredContent"]["reference"]
    state = asyncio.run(agent.call_tool("genecode_read_state", {"reference_id": ref["referenceId"]}))
    assert state.structured_content["reference"] == ref and ref["length"] == 12
    assert not rows[3]["result"]["isError"]
    assert not store.companion_server.launch_path.exists()


@pytest.mark.parametrize("client", ["codex", "deepseek"])
def test_single_client_install_is_isolated_and_idempotent(tmp_path, client):
    codex, dsh = tmp_path / "codex", tmp_path / "dsh"
    config = codex / "config.toml"
    desktop = dsh / "profiles" / "desktop" / "cordis.patch.yml"
    args = tmp_path / "project", tmp_path / "state", codex, dsh
    opts = dict(client=client, codex_app=client == "codex")
    target = config if client == "codex" else desktop
    target.parent.mkdir(parents=True)
    old = '[mcp_servers.other]\ncommand = "other"\n' if client == "codex" else '# unchanged\n[]\n'
    target.write_text(old, encoding="utf-8")
    assert install(*args, apply=False, **opts) is None
    assert target.read_text(encoding="utf-8") == old and not args[1].exists()
    backup = install(*args, apply=True, **opts)
    assert (backup / "0").read_text(encoding="utf-8") == old
    assert install(*args, apply=True, **opts) is None
    if client == "codex":
        assert not dsh.exists() and not (codex / "hooks.json").exists()
        settings = tomllib.loads(config.read_text(encoding="utf-8"))["mcp_servers"]
        assert settings["other"] == {"command": "other"}
        assert "--codex-app" in settings["genecode"]["args"]
    else:
        assert not codex.exists() and not (dsh / "profiles" / "headless").exists()
        text = desktop.read_text(encoding="utf-8")
        assert "# unchanged" in text and text.count("id: genecode-panel") == 1
        assert text.count("id: mcp-genecode") == 1 and "genecode-selection" not in text


def test_single_client_does_not_take_over_an_unrelated_connector(tmp_path):
    codex = tmp_path / "codex"
    codex.mkdir()
    original = '[mcp_servers.genecode]\ncommand = "another-tool"\n'
    (codex / "config.toml").write_text(original, encoding="utf-8")
    with pytest.raises(ValueError, match="different Codex service"):
        install(tmp_path / "project", tmp_path / "state", codex, tmp_path / "dsh",
                apply=True, client="codex", codex_app=True)
    assert (codex / "config.toml").read_text(encoding="utf-8") == original


def test_pair_survives_harness_profile_rewrite(tmp_path):
    codex, dsh = tmp_path / "codex", tmp_path / "dsh"
    args = tmp_path / "项目 A", tmp_path / "data", codex, dsh
    install(*args, apply=True)
    config = tomllib.loads((codex / "config.toml").read_text(encoding="utf-8"))["mcp_servers"]["genecode"]
    assert config["args"][-2:] == ["--panel", "codex"] and "--open-browser" not in config["args"]
    desktop = dsh / "profiles/desktop/cordis.patch.yml"
    headless = (dsh / "profiles/headless/cordis.patch.yml").read_text(encoding="utf-8")
    assert "id: genecode-panel" not in headless and "--open-browser" not in headless
    text = desktop.read_text(encoding="utf-8")
    panel = text.split("id: genecode-panel\n", 1)[1]
    module = Path(json.loads(panel.split("name: ", 1)[1].splitlines()[0]))
    assert module.parts[-2:] == ("dsh_panel", "index.js") and module.is_file()
    assert '"--panel", "deepseek"' in text and "--open-browser" not in text
    assert json.dumps(str(args[0].resolve()), ensure_ascii=False) in text
    welcome = "- id: ui-settings-general\n  config:\n    welcomeNoticeVersion: 'v1'\n"
    desktop.write_text(text.replace(END, welcome + END), encoding="utf-8")
    install(*args, apply=True)
    updated = desktop.read_text(encoding="utf-8")
    assert welcome in updated and updated.count("id: genecode-panel") == 1
    assert install(*args, apply=True) is None


def test_refuse_ambiguous_modes():
    for args in (["--panel", "codex", "--open-browser"], ["--panel", "deepseek"]):
        with pytest.raises(SystemExit):
            main(args)


def test_codex_native_panel_and_fallback_are_distinct(tmp_path):
    from genecode_mcp import __version__
    from genecode_mcp.mcp_server import APP_URI, CODEX_APP_URI

    project, data = tmp_path / "project", tmp_path / "data"
    project.mkdir()
    host, store = create_server(trusted_roots=[project], data_dir=data, shared=True, panel="codex", codex_app=True)
    ui = store.companion_server
    try:
        tools = {t.name: t.meta or {} for t in asyncio.run(host.list_tools())}
        opening = tools["genecode_open"]
        assert opening["ui"]["resourceUri"] == opening["openai/outputTemplate"] == CODEX_APP_URI
        assert CODEX_APP_URI != APP_URI and __version__ in CODEX_APP_URI
        assert opening["openai/ui"] == {"entrypoints": [{"type": "thread"}], "preferredModelDisplayMode": "fullscreen"}
        assert len([name for name in tools if name.startswith("genecode_")]) == 7
        assert len([m for m in tools.values() if m == {"ui": {"visibility": ["app"]}}]) == 14
        resource = list(asyncio.run(host.read_resource(CODEX_APP_URI)))[0]
        marker = '<meta name="genecode-host" content="codex">'
        assert marker in resource.content
        assert resource.meta["openai/ui"]["preferredDisplayMode"] == "fullscreen"

        def call(tool, **args):
            result = asyncio.run(host.call_tool(tool, args))
            assert not result.is_error
            return result.structured_content

        with patch("genecode_mcp.companion_http.webbrowser.open") as browser:
            doc = call("genecode_open")
            assert doc["panel"]["resourceUri"] == CODEX_APP_URI and doc["panel"]["placement"] == "right"
            assert "document" not in doc and "trustedRoots" not in doc and ui.token not in str(doc)
            request = urllib.request.Request(ui.url.split("/panel#")[0] + "/app.html", headers={"X-GeneCode-Token": ui.token})
            with urllib.request.urlopen(request) as page:
                assert marker not in page.read().decode()
            browser.assert_not_called()
        item = call("app_get_document", doc_id=doc["docId"])
        ref = call("app_pin_selection", doc_id=item["docId"], base_hash=item["baseHash"],
                   selection={"start": 9, "end": 22})["reference"]
        assert ref["length"] == 13
        state = call("genecode_read_state", reference_id=ref["referenceId"])["reference"]
        assert (state["length"], state["start"], state["end"], state["stale"]) == (13, 9, 22, False)
    finally:
        ui.stop()


def test_codex_app_pairing_is_scoped_and_reversible(tmp_path):
    from genecode_mcp.companion_http import _ALLOWED_APP_TOOLS
    from genecode_mcp.pair import TOOLS

    codex, dsh = tmp_path / "codex", tmp_path / "dsh"
    args = tmp_path / "project", tmp_path / "state", codex, dsh
    install(*args, apply=True)
    original = (codex / "config.toml").read_text(encoding="utf-8")
    desktop = dsh / "profiles" / "desktop" / "cordis.patch.yml"
    original_desktop = desktop.read_text(encoding="utf-8")
    assert install(*args, apply=True, codex_app=True)
    cfg = tomllib.loads((codex / "config.toml").read_text(encoding="utf-8"))["mcp_servers"]["genecode"]
    assert "--codex-app" in cfg["args"] and "--open-browser" not in cfg["args"]
    assert set(cfg["enabled_tools"]) == set(TOOLS) | _ALLOWED_APP_TOOLS
    assert not install(*args, apply=True, codex_app=True)
    assert desktop.read_text(encoding="utf-8") == original_desktop
    assert install(*args, apply=True)
    assert (codex / "config.toml").read_text(encoding="utf-8") == original
    for options in (["--codex-app"], ["--panel", "deepseek", "--codex-app"]):
        with pytest.raises(SystemExit):
            main(options)
