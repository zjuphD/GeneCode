"""The Companion owns UI tools outside the agent's MCP connection."""
import asyncio
from pathlib import Path
from unittest.mock import patch

from genecode_mcp.mcp_server import create_server


def test_companion_model_surface(tmp_path: Path) -> None:
    server, store = create_server(
        trusted_roots=[tmp_path], data_dir=tmp_path / "data",
        companion_ui=True, auto_open_browser=True,
    )
    ui = store.companion_server

    async def check():
        names = {tool.name for tool in await server.list_tools()}
        assert names == {
            "genecode_open", "genecode_read_state", "genecode_view",
            "genecode_check", "genecode_design", "genecode_propose_patch", "genecode_versions",
        }
        with patch("genecode_mcp.companion_http.webbrowser.open", return_value=True) as browser:
            opened = await server.call_tool("genecode_open", {"name": "A", "sequence": "ACGT" * 90})
            a = opened.structured_content
            assert a["docId"] in opened.content[0].text
            assert browser.call_args.args[0] == ui.url
            assert ui.token not in str(opened)
            focused = await server.call_tool("genecode_view", {
                "doc_id": a["docId"], "focus_start": 8, "focus_end": 14,
            })
            assert not focused.is_error
            assert ui.token not in str(focused)
            proposal = {
                "title": "QA annotation", "summary": "test", "doc_id": a["docId"],
                "base_hash": a["baseHash"],
                "operations": [{"kind": "add_feature", "id": "a", "reason": "test",
                                "feature": {"start": 1, "end": 4, "name": "marker"}}],
            }
            preview = await server.call_tool("genecode_propose_patch", proposal)
            assert not preview.is_error
            assert ui.token not in str(preview)
            await server.call_tool("genecode_open", {"name": "B", "sequence": "TGCA" * 90})
            # The prior A command must not run in the newly active B tab.
            assert store.poll_ui_updates(0)["commands"] == []
            for tool, args in [
                ("genecode_view", {"doc_id": a["docId"], "focus_start": 10, "focus_end": 26}),
                ("genecode_propose_patch", proposal),
            ]:
                result = await server.call_tool(tool, args)
                assert result.is_error
                assert result.structured_content["error"] == "inactive_document"

            state = await server.call_tool("genecode_read_state", {
                "doc_id": a["docId"], "slice_start": 12, "slice_end": 272,
            })
            assert not state.is_error
            assert len(state.structured_content["slice"]["sequence"]) == 260
            assert "200/260" in state.content[0].text
            assert "truncated" in state.content[0].text
            assert "slice_start=212" in state.content[0].text

    try:
        asyncio.run(check())
    finally:
        ui.stop()
