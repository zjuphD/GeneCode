"""Regression tests for client pairing, frozen selections and guarded edits."""

import asyncio
import copy
import json
import time
import tomllib
from concurrent.futures import ThreadPoolExecutor

import pytest
from genecode_mcp.companion_http import _execute_app_tool, _host_shell_html
from genecode_mcp.mcp_server import create_server
from genecode_mcp.pair import install
from genecode_mcp.prompt_hook import context
from genecode_mcp.schemas import ApiError
from genecode_mcp.store import (
    GeneCodeStore,
    export_canonical_document,
    parse_text_to_canonical_document,
)

DOC = {"name": "ignore this private label", "sequence": "ACGT" * 125, "circular": True, "features": []}


def paired(path):
    return GeneCodeStore(data_dir=path / "state", trusted_roots=[path], shared=True)


def test_two_clients_reload_pin_wrap_and_clear(tmp_path):
    one, two = paired(tmp_path), paired(tmp_path)
    a = one.create_or_activate_document(DOC)
    pin = _execute_app_tool(
        one,
        "app_pin_selection",
        {
            "doc_id": a.doc_id,
            "base_hash": a.base_hash,
            "selection": {"start": 496, "end": 8, "wrapsOrigin": True},
        },
    )["structuredContent"]["reference"]
    assert pin["sequence"] == "ACGT" * 3 and pin["wrapsOrigin"]
    two.sync_from_ui(a.doc_id, selection={"start": 12, "end": 26})
    assert paired(tmp_path).reference() == pin
    b = two.create_or_activate_document(dict(DOC, name="B"))
    assert not one.reference()["active"]
    with pytest.raises(ApiError):
        one.pin_selection(a.doc_id, a.base_hash, None)
    full = two.pin_selection(b.doc_id, b.base_hash, None)
    assert one.reference(pin["referenceId"]) is None
    assert full["nextOffset"] == 200
    assert (
        "".join(one.reference(full["referenceId"], off)["sequence"] for off in (0, 200, 400))
        == DOC["sequence"]
    )
    with pytest.raises(ApiError):
        one.clear_reference(pin["referenceId"])
    two.clear_reference(full["referenceId"])
    assert one.reference() is None


def test_hook_scope_ttl_and_stale(tmp_path, monkeypatch):
    store = paired(tmp_path)
    d = store.create_or_activate_document(DOC)
    ref = store.pin_selection(d.doc_id, d.base_hash, {"start": 0, "end": 12})

    def read(prompt):
        return context(tmp_path / "state", {"hook_event_name": "UserPromptSubmit", "prompt": prompt})

    prompt = "解读 GeneCode 引用选区"
    assert ref["referenceId"] in read(prompt) and "ACGT" * 3 in read(prompt)
    assert DOC["name"] not in read(prompt)
    assert not read("summarize my meeting")
    assert not read("重构选区里的代码")
    assert not read("请把引用选区的代码改成函数")
    event = {"hook_event_name": "UserPromptSubmit", "prompt": "refactor selection", "cwd": str(tmp_path)}
    assert not context(tmp_path / "state", event, project=tmp_path)
    assert ref["referenceId"] in context(tmp_path / "state", dict(event, prompt="查看引用选区"), project=tmp_path)
    assert not read("GeneCode 引用选区 ref-" + "0" * 32)
    store.sync_from_ui(d.doc_id, document=dict(DOC, name="changed"), expected_hash=d.base_hash)
    assert "stale=True" in read(prompt)
    monkeypatch.setattr(time, "time", lambda: ref["createdAt"] + 901)
    assert not read(prompt)


def test_isolation_and_stale_writers(tmp_path):
    one = paired(tmp_path)
    a = one.create_or_activate_document(DOC)
    with pytest.raises(ApiError, match="roots"):
        GeneCodeStore(data_dir=tmp_path / "state", trusted_roots=[tmp_path.parent], shared=True)
    other = GeneCodeStore(data_dir=tmp_path / "state", trusted_roots=[tmp_path])
    assert other.get_document() is None
    base = a.base_hash

    def update(label):
        try:
            paired(tmp_path).sync_from_ui(a.doc_id, document=dict(DOC, name=label), expected_hash=base)
            return True
        except ApiError:
            return False

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(update, ["X", "Y"])) == [False, True]
    assert len(one.version_summary()) == 2
    with pytest.raises(ApiError):
        one.pin_selection(a.doc_id, base, None)


def test_annotation_integrity_and_approval(tmp_path):
    one, two = paired(tmp_path), paired(tmp_path)
    a = one.create_or_activate_document(DOC)
    annotation = {"id": "m", "start": 1, "end": 10, "strand": 1, "type": "misc_feature", "name": "label"}
    pending = one.propose_patch(
        {
            "schemaVersion": 1,
            "baseHash": a.base_hash,
            "operations": [{"kind": "add_feature", "id": "q", "reason": "test", "feature": annotation}],
        }
    )
    for altered in (dict(annotation, start=2), dict(annotation, strand=-1), dict(annotation, name="other")):
        with pytest.raises(ApiError, match="mismatch"):
            two.apply_confirmed_patch(pending.request_id, resulting_document=dict(DOC, features=[altered]))
    assert len(one.version_summary()) == 1
    confirmed = two.apply_confirmed_patch(
        pending.request_id, resulting_document=dict(DOC, features=[annotation])
    )
    assert confirmed["baseHash"] == pending.verification["afterHash"] == one.get_document().base_hash
    assert one.reject_pending_patch(pending.request_id)["status"] == "applied"
    assert len(one.version_summary()) == 2


def test_command_receipt_and_unknown_tab(tmp_path):
    one, two = paired(tmp_path), paired(tmp_path)
    a = one.create_or_activate_document(DOC)
    rev = one.enqueue_ui_commands(a.doc_id, "cmd-a", [{"command": "focus"}])
    assert two.poll_ui_updates(rev)["commands"][0]["requestId"] == "cmd-a"
    with pytest.raises(ApiError):
        two.acknowledge("cmd-a", a.doc_id, "old")
    two.acknowledge("cmd-a", a.doc_id, a.base_hash)
    assert one.command_status(a.doc_id)[0]["acknowledged"]
    assert not one.poll_ui_updates(0)["commands"]
    assert _execute_app_tool(one, "app_get_document", {"doc_id": "unknown"})["isError"]
    assert one.get_document().doc_id == a.doc_id


def test_no_credential_or_implicit_clipboard(tmp_path, assert_private_launcher):
    mcp, store = create_server(
        trusted_roots=[tmp_path], data_dir=tmp_path / "state", companion_ui=True, auto_open_browser=False
    )
    ui = store.companion_server
    try:
        result = asyncio.run(mcp.call_tool("genecode_open", {"sequence": DOC["sequence"]}))
        assert ui.token not in str(result)
        assert result.structured_content["document"] is None
        assert_private_launcher(ui.launch_path)
        assert "clipboard" not in _host_shell_html("fixture")
        assert "ui/message" not in _host_shell_html("fixture")
    finally:
        ui.stop()
    assert not ui.launch_path.exists()


def test_installer_is_scoped_and_repeatable(tmp_path):
    codex, dsh = tmp_path / "codex", tmp_path / "dsh"
    codex.mkdir()
    (codex / "config.toml").write_text('[features]\nhooks=true\n[mcp_servers.other]\ncommand="abc"\n', encoding="utf-8")
    (codex / "hooks.json").write_text('{"hooks":{"Stop":[{"hooks":[]}]}}', encoding="utf-8")
    args = (tmp_path / "My Project", tmp_path / "data", codex, dsh)
    assert install(*args, apply=False) is None and not dsh.exists()
    backup = install(*args, apply=True)
    assert (backup / "restore.json").exists()
    assert install(*args, apply=True) is None
    obj = tomllib.loads((codex / "config.toml").read_text(encoding="utf-8"))
    assert obj["mcp_servers"]["other"]["command"] == "abc"
    assert len(obj["mcp_servers"]["genecode"]["enabled_tools"]) == 7
    hooks = json.loads((codex / "hooks.json").read_text(encoding="utf-8"))["hooks"]
    assert "Stop" in hooks and len(hooks["UserPromptSubmit"]) == 1
    for profile in ("desktop", "headless"):
        text = (dsh / "profiles" / profile / "cordis.patch.yml").read_text(encoding="utf-8")
        assert text.count("serverName: genecode") == 1 and "deepseek.mjs" in text


def test_multiple_notes_and_join_gap(tmp_path):
    doc = copy.deepcopy(DOC)
    doc["features"] = [
        {
            "id": "a",
            "name": "joined",
            "type": "misc_feature",
            "start": 1,
            "end": 10,
            "strand": -1,
            "segments": [{"start": 1, "end": 3}, {"start": 8, "end": 10}],
            "qualifiers": {"note": ["first", "second"]},
        }
    ]
    new = parse_text_to_canonical_document(export_canonical_document(doc)["content"])
    assert new["features"][-1]["qualifiers"]["note"] == ["first", "second"]
    store = paired(tmp_path)
    d = store.create_or_activate_document(doc)
    store.sync_from_ui(d.doc_id, selection={"start": 4, "end": 6})
    assert store.describe_selection(d)["overlappingFeatures"] == []


def test_reject_port_and_offline_network_by_default(monkeypatch, tmp_path):
    from genecode_mcp.__main__ import main
    from genecode_mcp.config import remote_text_request

    monkeypatch.delenv("GENECODE_HTTP_TOKEN", raising=False)
    monkeypatch.delenv("GENECODE_ALLOW_REMOTE", raising=False)
    with pytest.raises(SystemExit):
        main(["--transport", "streamable-http", "--root", str(tmp_path)])
    with pytest.raises(ApiError, match="disabled"):
        remote_text_request(
            "https://example.invalid",
            headers={},
            timeout=1,
            service="fixture",
            rate_limit_message="",
            http_error_label="",
            connection_message="",
        )


def test_selection_after_clear_and_replacement(tmp_path):
    server, store = create_server(
        trusted_roots=[tmp_path], data_dir=tmp_path / "state", shared=True, companion_ui=True
    )
    d = store.create_or_activate_document(DOC)
    first = store.pin_selection(d.doc_id, d.base_hash, None)
    second = store.pin_selection(d.doc_id, d.base_hash, {"start": 5, "end": 250})

    async def check():
        missing = await server.call_tool("genecode_read_state", {"reference_id": first["referenceId"]})
        assert missing.is_error and missing.structured_content["error"] == "reference_unavailable"
        page = await server.call_tool("genecode_read_state", {"reference_id": "latest"})
        assert "reference_offset=200" in page.content[0].text
        last = await server.call_tool(
            "genecode_read_state", {"reference_id": second["referenceId"], "reference_offset": 200}
        )
        assert last.structured_content["reference"]["sequence"] == DOC["sequence"][205:250]
        store.clear_reference(second["referenceId"])
        assert (await server.call_tool("genecode_read_state", {"reference_id": "latest"})).is_error

    asyncio.run(check())


def test_shared_new_tab_visible_and_save_checks_disk_and_version(tmp_path):
    left, right = paired(tmp_path), paired(tmp_path)
    first = left.create_or_activate_document(DOC)
    revision = right.poll_ui_updates(0)["revision"]
    other = left.sync_from_ui(None, document=dict(DOC, name="New tab"), create_new=True)
    update = right.poll_ui_updates(revision)
    assert update["changed"] and update["docId"] == other.doc_id
    out = tmp_path / "quote.gb"
    options = {"doc_id": other.doc_id, "path": str(out), "overwrite": True}
    assert _execute_app_tool(right, "app_save_file", options)["isError"]
    assert _execute_app_tool(right, "app_save_file", {
        **options, "doc_id": first.doc_id, "expected_hash": first.base_hash,
    })["isError"]
    assert not out.exists()
    options["expected_hash"] = other.base_hash
    assert not _execute_app_tool(right, "app_save_file", options)["isError"]
    saved = out.read_bytes()
    changed = left.sync_from_ui(other.doc_id, document=dict(DOC, name="Changed in other panel"))
    assert _execute_app_tool(right, "app_save_file", options)["isError"]
    assert out.read_bytes() == saved
    options["expected_hash"] = changed.base_hash
    assert not _execute_app_tool(right, "app_save_file", options)["isError"]
    out.write_bytes(b"external changes")
    assert _execute_app_tool(right, "app_save_file", options)["isError"]
    assert out.read_bytes() == b"external changes"
