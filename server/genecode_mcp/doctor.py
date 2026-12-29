"""Smoke-test the installed MCP transport and packaged editor in an empty workspace."""
from __future__ import annotations

import asyncio
import sys
import tempfile
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from . import __version__
from .mcp_server import APP_URI, CODEX_APP_URI


async def check(client: str, expected: str) -> None:
    if client not in {"codex", "deepseek", "workbuddy"} or expected != __version__:
        raise RuntimeError("Unexpected desktop client or installed GeneCode version.")
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        (root / "files").mkdir()
        args = ["-I", "-m", "genecode_mcp", "--shared", "--panel", client,
                "--root", str(root / "files"), "--data-dir", str(root / "private")]
        if client == "codex":
            args.append("--codex-app")
        params = StdioServerParameters(command=sys.executable, args=args)
        async with stdio_client(params) as (reader, writer), ClientSession(reader, writer) as session:
            hello = await session.initialize()
            if hello.server_info.name != "genecode" or hello.server_info.version != expected:
                raise RuntimeError("GeneCode MCP handshake failed.")
            tools = {tool.name: tool for tool in (await session.list_tools()).tools}
            if not {"genecode_open", "genecode_read_state"} <= tools.keys():
                raise RuntimeError("GeneCode tools are missing.")
            uri = CODEX_APP_URI if client == "codex" else APP_URI
            resource = (await session.read_resource(uri)).contents[0]
            if "__GENECODE_MCP_APP__=true" not in resource.text:
                raise RuntimeError("The packaged editor is missing.")
            if 'name="genecode-language"' not in resource.text or "Attach selection" not in resource.text:
                raise RuntimeError("Bilingual editor resources are missing.")
            if client == "deepseek":
                if any(name.startswith("app_") for name in tools):
                    raise RuntimeError("Unexpected editor-only tools on the DeepSeek agent connection.")
                if not (Path(__file__).parent / "dsh_panel" / "client.js").is_file():
                    raise RuntimeError("DeepSeek Harness panel is missing.")
            elif "app_language" not in tools or (tools["app_language"].meta or {}).get("ui", {}).get("visibility") != ["app"]:
                raise RuntimeError("The language preference must be available only to the editor.")
            elif (tools["genecode_open"].meta or {}).get("ui", {}).get("resourceUri") != uri:
                raise RuntimeError("Editor declaration does not match the packaged resource.")
            print(f"PASS GeneCode {expected} / {client} / isolated MCP stdio handshake and UI resource. Desktop UI not tested.")


if __name__ == "__main__":
    asyncio.run(check(*sys.argv[1:]))
