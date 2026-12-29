"""End-to-end tests for GeneCode deterministic engine, verifier, store, and MCP App server."""
from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from genecode_mcp.mcp_server import APP_URI, create_server
from genecode_mcp.primer_tm import primer_annotation_tm
from genecode_mcp.verify import (
    SEQUENCE_BOUNDARY,
    fingerprint_document,
    resolve_interval,
    reverse_complement,
    verify_and_preview_patch,
)


def _sample_doc() -> dict:
    return {
        "name": "TestPlasmid",
        "sequence": "ATGCGATCGATCGGAATTCGCTAGCTAGCTAAGCTTGCATGC",
        "circular": True,
        "accession": None,
        "version": None,
        "features": [
            {
                "id": "f-mcs",
                "name": "MCS",
                "type": "misc_feature",
                "start": 13,
                "end": 36,
                "strand": 1,
                "qualifiers": {"label": ["MCS"]},
            }
        ],
    }


def test_iupac_reverse_complement_and_origin_wrapping() -> None:
    rc = reverse_complement("ATGRYSWN")
    assert rc["sequence"] == "NWSRYCAT"
    assert rc["unknown"] == []

    doc = _sample_doc()
    seq = doc["sequence"]
    # Origin-spanning circular slice [38, 4) -> last 4 bases + first 4 bases
    wrapped = resolve_interval(seq, len(seq) - 4, 4, circular=True)
    assert wrapped["ok"] is True
    assert wrapped["wrapsOrigin"] is True
    assert wrapped["length"] == 8
    assert wrapped["sequence"] == seq[-4:] + seq[:4]


def test_fingerprint_determinism_and_patch_verification() -> None:
    doc = _sample_doc()
    h1 = fingerprint_document(doc)
    assert h1.startswith("fnv1a64-v1:")
    assert len(h1) == len("fnv1a64-v1:") + 16
    assert fingerprint_document(doc) == h1

    # Stale baseHash must fail closed
    stale = verify_and_preview_patch(
        doc,
        {
            "schemaVersion": 1,
            "id": "p-stale",
            "title": "Stale",
            "summary": "Stale test",
            "baseHash": "fnv1a64-v1:0000000000000000",
            "operations": [{"id": "op1", "type": "insert", "position": 0, "sequence": "AAA", "reason": "test"}],
        },
    )
    assert stale["ok"] is False
    assert any("Stale baseHash" in e for e in stale["errors"])

    # Valid replace + add_feature must shift coordinates and succeed
    good = verify_and_preview_patch(
        doc,
        {
            "schemaVersion": 1,
            "id": "p-good",
            "title": "Mutate EcoRI",
            "summary": "Disrupt EcoRI site",
            "baseHash": h1,
            "operations": [
                {
                    "id": "op1",
                    "type": "replace",
                    "start": 13,
                    "end": 19,
                    "expectedSequence": "GAATTC",
                    "sequence": "GAATCC",
                    "reason": "Silent point mutation disrupting EcoRI",
                },
                {
                    "id": "op2",
                    "type": "add_feature",
                    "feature": {
                        "id": "f-mut",
                        "name": "Mutated site",
                        "type": "misc_feature",
                        "start": 13,
                        "end": 19,
                        "strand": 1,
                        "qualifiers": {},
                    },
                    "reason": "Annotate edited site",
                },
            ],
        },
    )
    assert good["ok"] is True
    assert good["boundary"] == SEQUENCE_BOUNDARY
    assert good["resultingDocument"]["sequence"][13:19] == "GAATCC"
    assert len(good["resultingDocument"]["features"]) == 2
    assert good["afterHash"] != h1


def test_primer_tm_santalucia() -> None:
    res = primer_annotation_tm({"bindingSequence": "GTAAAACGACGGCCAGT"})
    assert res["method"] == "santalucia-1998-primer3"
    assert 50.0 <= res["tmC"] <= 68.0


def test_mcp_app_tools_visibility_and_confirm_workflow(tmp_path: Path) -> None:
    mcp, store = create_server(trusted_roots=[tmp_path], data_dir=tmp_path / "data")

    async def run() -> None:
        tools = {t.name: t for t in await mcp.list_tools()}
        resources = {str(r.uri): r for r in await mcp.list_resources()}

        # Resource check
        assert APP_URI in resources
        assert resources[APP_URI].mime_type == "text/html;profile=mcp-app"

        # Entrypoint & visibility security invariant check (side pane ONLY — no standalone global full-screen)
        open_meta = tools["genecode_open"].meta or {}
        assert open_meta["ui"]["resourceUri"] == APP_URI
        assert open_meta["openai/outputTemplate"] == APP_URI
        eps = open_meta["com.google.antigravity/ui"]["entrypoints"]
        assert [ep["type"] for ep in eps] == ["aux_pane"]

        for app_only_tool in (
            "app_get_document",
            "app_apply_patch",
            "app_reject_patch",
            "app_sync_document",
            "app_rollback_version",
            "app_save_file",
        ):
            assert tools[app_only_tool].meta == {"ui": {"visibility": ["app"]}}

        # 1. Open bundled pUC19 demo with empty {} (simulating side-pane "+" launch!)
        open_res = await mcp.call_tool("genecode_open", {})
        # FastMCP / MCPServer call_tool may return CallToolResult or list; normalize via store
        rec = store.get_document()
        assert rec is not None
        assert rec.document["name"] == "pUC19"
        assert len(rec.document["sequence"]) == 2686
        assert rec.document["circular"] is True
        initial_hash = rec.base_hash

        # 2. Verify EcoRI site at 0-based [395, 401)
        eco = resolve_interval(rec.document["sequence"], 395, 401, circular=True)
        assert eco["sequence"] == "GAATTC"

        # 3. Model proposes patch -> MUST NOT mutate document yet!
        pend = store.propose_patch(
            {
                "schemaVersion": 1,
                "id": "p-puc19-tag",
                "title": "Insert 6xHis tag at EcoRI",
                "summary": "Insert CATCACCATCACCATCAC right after EcoRI",
                "baseHash": initial_hash,
                "operations": [
                    {
                        "id": "ins-his",
                        "type": "insert",
                        "position": 401,
                        "sequence": "CATCACCATCACCATCAC",
                        "reason": "Add 6xHis tag in polylinker",
                    }
                ],
            }
        )
        assert pend.status == "pending"
        assert store.get_document().base_hash == initial_hash
        assert len(store.get_document().document["sequence"]) == 2686

        # 4. Human confirms in UI -> app_apply_patch commits new version
        committed = store.apply_confirmed_patch(pend.request_id)
        assert committed["ok"] is True
        assert committed["length"] == 2686 + 18
        assert store.get_document().base_hash != initial_hash
        assert len(store.version_summary()) == 2

        # 5. Save atomically inside trusted root and verify outside-root is blocked
        saved = store.save_document_to_file(None, path=str(tmp_path / "pUC19_his.gb"))
        assert Path(saved["path"]).exists()
        with pytest.raises(Exception, match="outside trusted roots"):
            store.save_document_to_file(None, path="/etc/should_not_write.gb")

        # 6. Rollback creates a 3rd immutable version restoring original baseHash
        orig_ver_id = store.version_summary()[-1]["versionId"]
        rolled = store.rollback_version(None, orig_ver_id)
        assert rolled["baseHash"] == initial_hash
        assert len(store.version_summary()) == 3

        # 7. Deterministic restriction scan works on active plasmid
        scan_res = await mcp.call_tool("genecode_design", {"task": "scan_sites", "params": {"enzymes": ["EcoRI", "HindIII"]}})
        assert scan_res is not None

        # 8. Live selection sync enriches genecode_read_state with overlapping features & GC%
        store.sync_from_ui(None, selection={"start": 395, "end": 452, "wrapsOrigin": False})
        sel_summary = store.describe_selection(store.get_document())
        assert sel_summary is not None
        assert sel_summary["length"] == 57
        feat_names = {f["name"] for f in sel_summary["overlappingFeatures"]}
        assert "MCS (Polylinker)" in feat_names
        assert "lacZ-alpha" in feat_names

        # 9. poll_ui_updates recovers cleanly if client holds a higher revision from before server restart
        restart_poll = store.poll_ui_updates(since_revision=9999)
        assert restart_poll["changed"] is True
        assert restart_poll["restarted"] is True
        assert restart_poll["document"]["name"] == "pUC19"

        # 10. Multi-tab independent docId mapping: creating a 2nd UI tab does NOT overwrite tab 1
        doc_a = store.get_document()
        assert doc_a is not None
        doc_a_id = doc_a.doc_id
        doc_a_ver_count = len(store.version_summary(doc_a_id))
        doc_b = store.sync_from_ui(
            None,
            document={"name": "GFP_Insert", "sequence": "ATGGTGAGCAAGGGCGAGGAGCTGTTCACC", "circular": False, "features": []},
            create_new=True,
            summary="Opened GFP_Insert in tab 2",
        )
        assert doc_b.doc_id != doc_a_id
        assert store.get_document().doc_id == doc_b.doc_id
        assert len(store.version_summary(doc_a_id)) == doc_a_ver_count  # Tab 1 history untouched!
        # Switching back to tab 1 activates doc_a without creating a spurious version
        switched_back = store.sync_from_ui(doc_a_id, clear_selection=True)
        assert switched_back.doc_id == doc_a_id
        assert store.get_document().doc_id == doc_a_id
        assert len(store.version_summary(doc_a_id)) == doc_a_ver_count
        assert store.get_document(doc_b.doc_id).document["name"] == "GFP_Insert"

    asyncio.run(run())


def test_live_stdio_mcp_app_protocol(tmp_path: Path) -> None:
    """Verify real JSON-RPC stdio MCP transport, ui:// HTML resource, and confirm workflow."""
    from mcp import ClientSession, StdioServerParameters
    from mcp.client.stdio import stdio_client

    import sys

    async def run() -> None:
        params = StdioServerParameters(
            command=sys.executable,
            args=["-m", "genecode_mcp", "--root", str(tmp_path), "--data-dir", str(tmp_path / "data")],
        )
        async with stdio_client(params) as (read, write):
            async with ClientSession(read, write) as session:
                init = await session.initialize()
                assert init.server_info.name == "genecode"

                resources = await session.list_resources()
                assert any(str(r.uri) == APP_URI for r in resources.resources)
                html_res = await session.read_resource(APP_URI)
                html_text = html_res.contents[0].text
                assert html_res.contents[0].mime_type == "text/html;profile=mcp-app"
                assert "__GENECODE_MCP_APP__=true" in html_text
                assert len(html_text.encode("utf-8")) < 10 * 1024 * 1024

                opened = await session.call_tool("genecode_open", {})
                assert not opened.is_error
                h0 = opened.structured_content["baseHash"]

                scan = await session.call_tool("genecode_design", {"task": "scan_sites", "params": {"enzymes": ["EcoRI", "HindIII"]}})
                assert not scan.is_error
                assert "EcoRI" in scan.content[0].text
                assert "397" in scan.content[0].text
                assert "HindIII" in scan.content[0].text
                assert "448" in scan.content[0].text

                prop = await session.call_tool(
                    "genecode_propose_patch",
                    {
                        "title": "Silent EcoRI knockout",
                        "summary": "GAATTC -> GAATCC",
                        "base_hash": h0,
                        "operations": [
                            {
                                "id": "op-ecori",
                                "type": "replace",
                                "start": 395,
                                "end": 401,
                                "expectedSequence": "GAATTC",
                                "sequence": "GAATCC",
                                "reason": "Remove EcoRI site",
                            }
                        ],
                    },
                )
                assert not prop.is_error
                req_id = prop.structured_content["requestId"]

                applied = await session.call_tool("app_apply_patch", {"request_id": req_id})
                assert not applied.is_error
                assert applied.structured_content["baseHash"] != h0

                state = await session.call_tool("genecode_read_state", {"slice_start": 395, "slice_end": 401})
                assert state.structured_content["slice"]["sequence"] == "GAATCC"

    asyncio.run(run())


def test_companion_ui_bridge_auth_and_shared_store(tmp_path: Path) -> None:
    """Verify localhost companion UI enforces per-process token, app-only allowlist, and shared store."""
    import json
    import urllib.error
    import urllib.request

    mcp, store = create_server(
        trusted_roots=[tmp_path],
        data_dir=tmp_path / "data",
        companion_ui=True,
        auto_open_browser=False,
    )
    companion = getattr(store, "companion_server", None)
    assert companion is not None

    async def run() -> None:
        try:
            opened = await mcp.call_tool("genecode_open", {})
            assert opened is not None
            url = companion.url
            assert url.startswith("http://127.0.0.1:")
            base_url = url.split("?")[0].rstrip("/")

            # 1. Missing/invalid token must be rejected with 403
            with pytest.raises(urllib.error.HTTPError) as exc_info:
                urllib.request.urlopen(f"{base_url}/")
            assert exc_info.value.code == 403

            with pytest.raises(urllib.error.HTTPError) as exc_info:
                urllib.request.urlopen(f"{base_url}/app.html?t=wrong-token")
            assert exc_info.value.code == 403

            # 2. Valid token serves host shell and bundled single-file MCP App
            shell_html = urllib.request.urlopen(url).read().decode("utf-8")
            assert 'sandbox="allow-scripts allow-forms allow-downloads"' in shell_html
            app_html = urllib.request.urlopen(f"{base_url}/app.html?t={companion.token}").read().decode("utf-8")
            assert "__GENECODE_MCP_APP__=true" in app_html

            def post_tool(name: str, arguments: dict, token: str | None = companion.token) -> dict:
                req = urllib.request.Request(
                    f"{base_url}/api/mcp-tool",
                    data=json.dumps({"name": name, "arguments": arguments}).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        **({"X-GeneCode-Token": token} if token else {}),
                    },
                    method="POST",
                )
                return json.loads(urllib.request.urlopen(req).read().decode("utf-8"))

            # 3. Missing header token or model-only tool call must return 403
            with pytest.raises(urllib.error.HTTPError) as exc_info:
                post_tool("app_get_document", {}, token=None)
            assert exc_info.value.code == 403

            with pytest.raises(urllib.error.HTTPError) as exc_info:
                post_tool("genecode_design", {"task": "scan_sites"})
            assert exc_info.value.code == 403

            # 4. Shared store workflow: propose via MCP, confirm via companion HTTP, read back via MCP
            doc_resp = post_tool("app_get_document", {})
            assert doc_resp["isError"] is False
            h0 = doc_resp["structuredContent"]["baseHash"]
            assert doc_resp["structuredContent"]["document"]["name"] == "pUC19"

            pend = store.propose_patch(
                {
                    "schemaVersion": 1,
                    "id": "p-companion-ecori",
                    "title": "Silent EcoRI knockout",
                    "summary": "GAATTC -> GAATCC",
                    "baseHash": h0,
                    "operations": [
                        {
                            "id": "op-ecori",
                            "type": "replace",
                            "start": 395,
                            "end": 401,
                            "expectedSequence": "GAATTC",
                            "sequence": "GAATCC",
                            "reason": "Remove EcoRI site via companion UI",
                        }
                    ],
                }
            )
            poll = post_tool("app_poll_updates", {"since_revision": 0})
            assert poll["structuredContent"]["pendingPatch"]["requestId"] == pend.request_id

            applied = post_tool("app_apply_patch", {"request_id": pend.request_id})
            assert applied["isError"] is False
            assert applied["structuredContent"]["baseHash"] != h0
            assert store.get_document().document["sequence"][395:401] == "GAATCC"
        finally:
            companion.stop()

    asyncio.run(run())
