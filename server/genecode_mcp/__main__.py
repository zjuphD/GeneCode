"""Entry point for running GeneCode MCP App over stdio (default) or Streamable HTTP."""
from __future__ import annotations

import argparse
import hmac
import os
import webbrowser
from pathlib import Path

from .mcp_server import create_server


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="GeneCode MCP App Server")
    parser.add_argument(
        "--transport",
        choices=("stdio", "streamable-http"),
        default="stdio",
        help="MCP transport protocol (default: stdio).",
    )
    parser.add_argument(
        "--root",
        action="append",
        dest="roots",
        default=[],
        help="Trusted directory for reading/saving sequence files (repeatable).",
    )
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=None,
        help="Persistent directory for run journal and NCBI/Ensembl cache.",
    )
    parser.add_argument(
        "--app-html",
        type=Path,
        default=None,
        help="Override path to the single-file GeneCode MCP App HTML bundle.",
    )
    parser.add_argument(
        "--companion-ui",
        action="store_true",
        default=None,
        help="Enable localhost-only browser companion UI bridge (for hosts without native ui:// iframe rendering, e.g. Codex).",
    )
    parser.add_argument(
        "--open-browser",
        action="store_true",
        default=None,
        help="Automatically open the companion UI in the default browser on genecode_open/propose_patch when no tab is active.",
    )
    parser.add_argument(
        "--companion-port",
        type=int,
        default=None,
        help="Optional localhost port for the companion UI bridge (default: 0 = ephemeral).",
    )
    parser.add_argument("--codex-app", action="store_true", help="Enable native Codex conversation UI on clients enforcing MCP Apps visibility.")
    parser.add_argument("--panel", choices=("codex", "deepseek", "workbuddy"), help="Open the editor inside a desktop host.")
    parser.add_argument("--http-port", type=int, default=8000, help="Loopback MCP HTTP port (default 8000).")
    parser.add_argument("--http-token-file", type=Path, help="Private bearer token file for loopback HTTP.")
    parser.add_argument("--shared", action="store_true", help="Pair local clients using one private --data-dir.")
    parser.add_argument("--launch-editor", action="store_true", help="Open the most recent private local editor.")
    parser.add_argument("--allow-remote", action="store_true", help="Allow remote database lookups.")
    args = parser.parse_args(argv)
    if (args.shared or args.launch_editor) and not args.data_dir:
        parser.error("--data-dir is required for pairing or launching the editor")
    if args.codex_app and args.panel != "codex":
        parser.error("--codex-app requires --panel codex")
    if args.panel and (args.open_browser or args.launch_editor or
                       (args.panel != "workbuddy" and args.transport != "stdio")):
        parser.error("Panel cannot launch an external browser. Only WorkBuddy also supports loopback HTTP.")
    if args.http_token_file and args.transport != "streamable-http":
        parser.error("--http-token-file requires --transport streamable-http")
    if args.panel == "workbuddy" and args.companion_ui:
        parser.error("WorkBuddy uses the native MCP App. Remove --companion-ui.")
    if args.panel == "deepseek" and not args.shared:
        parser.error("DeepSeek's right panel requires a shared workspace.")
    if args.launch_editor:
        if os.name == "nt":
            # Windows os.kill(pid, 0) is not the POSIX process-existence check.
            parser.error("Use the native desktop panel on Windows. Standalone launcher lookup is unsupported.")
        from urllib.parse import urlsplit
        for path in sorted(args.data_dir.expanduser().glob("editor-*.url"), key=lambda p: p.stat().st_mtime, reverse=True):
            try:
                os.kill(int(path.name.split("-")[1]), 0)
                url = path.read_text().strip()
                parsed = urlsplit(url)
                if parsed.scheme == "http" and parsed.hostname == "127.0.0.1" and parsed.port and parsed.path == "/":
                    webbrowser.open(url)
                    return
            except (OSError, ValueError):
                continue
        parser.error("No running local editor. Call genecode_open first.")
    if args.allow_remote:
        os.environ["GENECODE_ALLOW_REMOTE"] = "1"
    if args.transport == "streamable-http":
        if not 1 <= args.http_port <= 65535:
            parser.error("--http-port must be in 1..65535")
        if args.http_token_file:
            from .pair import load_http_token
            token = load_http_token(args.http_token_file.expanduser())
        else:
            token = os.environ.get("GENECODE_HTTP_TOKEN", "")
        if len(token) < 32 or not token.isascii() or not token.isprintable():
            parser.error("Set a strong GENECODE_HTTP_TOKEN (at least 32 printable ASCII characters) for HTTP.")
        args.companion_ui = args.panel != "workbuddy"
    mcp, store = create_server(
        trusted_roots=args.roots or None,
        data_dir=args.data_dir,
        shared=args.shared,
        app_html=args.app_html,
        companion_ui=args.companion_ui,
        auto_open_browser=args.open_browser,
        companion_port=args.companion_port,
        panel=args.panel,
        codex_app=args.codex_app,
    )
    try:
        if args.transport == "stdio":
            mcp.run(transport="stdio")
        else:
            import uvicorn
            from starlette.responses import JSONResponse
            # WorkBuddy can use separate connections for app resources and chat.
            app = mcp.streamable_http_app(stateless_http=args.panel == "workbuddy",
                                          json_response=args.panel == "workbuddy")
            expected = f"Bearer {token}".encode()

            async def authenticated(scope, receive, send):
                if scope["type"] == "http":
                    headers = dict(scope["headers"])
                    if not hmac.compare_digest(headers.get(b"authorization", b""), expected):
                        await JSONResponse({"error": "unauthorized"}, status_code=401)(scope, receive, send)
                        return
                await app(scope, receive, send)

            uvicorn.run(authenticated, host="127.0.0.1", port=args.http_port, access_log=False)
    finally:
        companion = getattr(store, "companion_server", None)
        if companion is not None:
            companion.stop()


if __name__ == "__main__":
    main()
