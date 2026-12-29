"""Optional localhost-only SEP-1865 Companion UI bridge for MCP hosts without native ui:// iframe rendering (e.g. Codex).

Runs a lightweight stdlib ThreadingHTTPServer bound strictly to 127.0.0.1 on an ephemeral port.
It serves a thin SEP-1865 host wrapper that mounts the exact same single-file `ui://genecode/app.html`
inside a sandboxed iframe and forwards `visibility: ["app"]` tool calls directly to the shared
`GeneCodeStore` in this process—protected by a per-process random bearer token.
"""
from __future__ import annotations

import hmac
import json
import os
import secrets
import threading
import time
import urllib.parse
import webbrowser
from contextlib import closing
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable

from . import __version__
from .language import language_settings
from .primer_tm import primer_annotation_tm
from .schemas import ApiError
from .store import GeneCodeStore

_ALLOWED_APP_TOOLS = frozenset({
    "app_language",
    "app_get_document",
    "app_pin_selection",
    "app_clear_reference",
    "app_ack_command",
    "app_apply_patch",
    "app_reject_patch",
    "app_sync_document",
    "app_rollback_version",
    "app_list_files",
    "app_open_file",
    "app_save_file",
    "app_poll_updates",
    "app_primer_tm",
})


def _host_shell_html(token: str | None) -> str:
    # Minimal SEP-1865 host wrapper that speaks @modelcontextprotocol/ext-apps over postMessage
    # and routes app-only tools directly into our localhost companion endpoint.
    tok_json = json.dumps(token)
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>GeneCode — Molecular Design Workbench</title>
  <style>
    html, body {{ margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #f5f3ea; }}
    @media (prefers-color-scheme: dark) {{ html, body {{ background: #14171d; }} }}
    #gc-frame {{ width: 100%; height: 100%; border: 0; display: block; }}
  </style>
</head>
<body>
  <iframe id="gc-frame" sandbox="allow-scripts allow-forms allow-downloads"></iframe>
  <script>
    const launch = {tok_json};
    function panelToken() {{
      const fragment = new URLSearchParams(location.hash.slice(1)).get("t");
      if (fragment) history.replaceState(null, "", location.pathname);
      try {{
        if (fragment) sessionStorage.setItem("gc.session", fragment);
        return fragment || sessionStorage.getItem("gc.session");
      }} catch {{ return fragment; }}
    }}
    const TOKEN = launch || panelToken();
    const frame = document.getElementById("gc-frame");
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    function hostContextFor(dark) {{
      return {{
        theme: dark ? "dark" : "light",
        displayMode: "inline",
        platform: "web",
        styles: {{
          variables: dark
            ? {{
                "--color-background-primary": "#14171d",
                "--color-background-secondary": "#1d222b",
                "--color-text-primary": "#edf1f7",
                "--color-text-secondary": "#aeb8c7",
                "--color-text-tertiary": "#7d899b",
                "--color-border-primary": "#2e3644",
                "--color-border-secondary": "#242b37",
              }}
            : {{
                "--color-background-primary": "#f5f3ea",
                "--color-background-secondary": "#ede9dd",
                "--color-text-primary": "#1c1f24",
                "--color-text-secondary": "#555a63",
                "--color-text-tertiary": "#777c85",
                "--color-border-primary": "#dfd9c9",
                "--color-border-secondary": "#e7e2d4",
              }},
        }},
      }};
    }}

    mq.addEventListener("change", (ev) => {{
      if (!frame.contentWindow) return;
      frame.contentWindow.postMessage({{
        jsonrpc: "2.0",
        method: "ui/notifications/host-context-changed",
        params: hostContextFor(ev.matches),
      }}, "*");
    }});

    async function callTool(name, args) {{
      const resp = await fetch("/api/mcp-tool", {{
        method: "POST",
        headers: {{
          "Content-Type": "application/json",
          "X-GeneCode-Token": TOKEN,
        }},
        body: JSON.stringify({{ name, arguments: args || {{}} }}),
      }});
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || ("HTTP " + resp.status));
      return data;
    }}

    window.addEventListener("message", async (ev) => {{
      if (ev.source !== frame.contentWindow) return;
      const msg = ev.data;
      if (!msg || msg.jsonrpc !== "2.0") return;

      if (msg.method === "ui/initialize") {{
        frame.contentWindow.postMessage({{
          jsonrpc: "2.0",
          id: msg.id,
          result: {{
            protocolVersion: msg.params?.protocolVersion || "2026-01-26",
            hostInfo: {{ name: "genecode-companion", version: "{__version__}" }},
            hostCapabilities: {{
              serverTools: {{}},
            }},
            hostContext: hostContextFor(mq.matches),
          }},
        }}, "*");
        return;
      }}

      if (msg.method === "ui/notifications/initialized") {{
        try {{
          const initial = await callTool("app_get_document", {{}});
          frame.contentWindow.postMessage({{
            jsonrpc: "2.0",
            method: "ui/notifications/tool-result",
            params: initial,
          }}, "*");
        }} catch (err) {{
          console.error("Failed to bootstrap document:", err);
        }}
        return;
      }}

      if (msg.method === "tools/call") {{
        try {{
          const result = await callTool(msg.params?.name, msg.params?.arguments || {{}});
          frame.contentWindow.postMessage({{ jsonrpc: "2.0", id: msg.id, result }}, "*");
        }} catch (err) {{
          frame.contentWindow.postMessage({{
            jsonrpc: "2.0",
            id: msg.id,
            error: {{ code: -32000, message: String(err && err.message ? err.message : err) }},
          }}, "*");
        }}
        return;
      }}

    }});

    fetch("/app.html", {{ headers: {{ "X-GeneCode-Token": TOKEN }} }})
      .then((r) => {{ if (!r.ok) throw new Error(); return r.text(); }})
      .then((html) => {{ frame.srcdoc = html; }})
      .catch(() => {{
        document.body.textContent = navigator.language.toLowerCase().startsWith("zh")
          ? "GeneCode 连接已过期。请在对话中重新打开 GeneCode。"
          : "GeneCode connection expired. Reopen GeneCode in your chat.";
      }});
  </script>
</body>
</html>
"""


def _execute_app_tool(store: GeneCodeStore, name: str, args: dict[str, Any]) -> dict[str, Any]:
    """Execute one `visibility: ["app"]` tool directly against the shared GeneCodeStore."""
    if name not in _ALLOWED_APP_TOOLS:
        raise PermissionError(f"Tool '{name}' is not allowed from the companion UI.")

    def _ok(text: str, structured: dict[str, Any]) -> dict[str, Any]:
        return {
            "content": [{"type": "text", "text": text}],
            "structuredContent": structured,
            "isError": False,
        }

    def _err(text: str, structured: dict[str, Any]) -> dict[str, Any]:
        return {
            "content": [{"type": "text", "text": text}],
            "structuredContent": structured,
            "isError": True,
        }

    try:
        if name == "app_language":
            return _ok("Editor language.", language_settings(args.get("preference")))
        if name == "app_pin_selection":
            ref = store.pin_selection(args["doc_id"], args["base_hash"], args["selection"])
            return _ok("Pinned reference.", {"ok": True, "reference": ref, "shared": bool(store.workspace)})
        if name == "app_clear_reference":
            store.clear_reference(args["reference_id"])
            return _ok("Cleared reference.", {"ok": True})
        if name == "app_ack_command":
            store.acknowledge(args["request_id"], args["doc_id"], args["base_hash"])
            return _ok("Acknowledged.", {"ok": True})
        if name == "app_get_document":
            rec = store.get_document(args.get("doc_id"))
            if rec is None and args.get("doc_id"):
                raise ApiError("Unknown document.")
            rec = rec or store.open_demo_plasmid()
            pending = store.get_pending_patch(rec.doc_id)
            return _ok("Loaded document for UI.", {
                "ok": True,
                "docId": rec.doc_id,
                "document": rec.document,
                "baseHash": rec.base_hash,
                "filePath": rec.file_path,
                "dirty": rec.dirty,
                "selection": rec.selection,
                "reference": store.reference(),
                "shared": bool(store.workspace),
                "editorUi": rec.editor_ui,
                "versions": store.version_summary(rec.doc_id),
                "documents": store.list_documents(),
                "trustedRoots": store.trusted_roots,
                "pendingPatch": {
                    "requestId": pending.request_id,
                    "patch": pending.patch,
                    "verification": {k: v for k, v in pending.verification.items() if k != "resultingDocument"},
                } if pending else None,
            })

        if name == "app_apply_patch":
            res = store.apply_confirmed_patch(
                str(args["request_id"]),
                resulting_document=args.get("resulting_document"),
            )
            rec = store.get_document(res["docId"])
            res["versions"] = store.version_summary(res["docId"]) if rec else []
            return _ok(f"Applied patch {args['request_id']}.", res)

        if name == "app_reject_patch":
            res = store.reject_pending_patch(
                str(args["request_id"]),
                reason=str(args.get("reason") or "Declined by user"),
            )
            return _ok(f"Rejected patch {args['request_id']}.", res)

        if name == "app_sync_document":
            rec = store.sync_from_ui(
                args.get("doc_id"),
                document=args.get("document"),
                selection=args.get("selection"),
                clear_selection=bool(args.get("clear_selection", False)),
                editor_ui=args.get("editor_ui"),
                file_path=args.get("file_path"),
                create_new=bool(args.get("create_new", False)),
                expected_hash=args.get("expected_hash"),
                summary=str(args.get("summary") or "Manual edit in editor"),
            )
            return _ok("Synced UI state.", {
                "ok": True,
                "docId": rec.doc_id,
                "baseHash": rec.base_hash,
                "dirty": rec.dirty,
                "versions": store.version_summary(rec.doc_id),
                "documents": store.list_documents(),
            })

        if name == "app_rollback_version":
            res = store.rollback_version(args.get("doc_id"), str(args["version_id"]))
            res["versions"] = store.version_summary(res["docId"])
            return _ok(f"Rolled back to {args['version_id']}.", res)

        if name == "app_list_files":
            return _ok("Listed files.", {"ok": True, **store.list_files(args.get("directory"))})

        if name == "app_open_file":
            rec = store.open_file(str(args["path"]))
            return _ok(f"Opened {rec.document['name']}.", {
                "ok": True,
                "docId": rec.doc_id,
                "document": rec.document,
                "baseHash": rec.base_hash,
                "filePath": rec.file_path,
                "dirty": rec.dirty,
                "versions": store.version_summary(rec.doc_id),
                "documents": store.list_documents(),
            })

        if name == "app_save_file":
            res = store.save_document_to_file(
                args.get("doc_id"),
                path=args.get("path"),
                fmt=args.get("fmt"),
                allow_lossy=bool(args.get("allow_lossy", False)),
                overwrite=bool(args.get("overwrite", False)),
                expected_hash=args.get("expected_hash"),
            )
            return _ok(f"Saved {res['path']}.", res)

        if name == "app_poll_updates":
            since = int(args.get("since_revision", 0))
            return _ok("Polled updates.", {"ok": True, **store.poll_ui_updates(since_revision=since)})

        if name == "app_primer_tm":
            res = primer_annotation_tm({"bindingSequence": str(args.get("binding_sequence") or "")})
            return _ok(f"Tm = {res['tmC']} °C", {"ok": True, **res})

        raise ApiError(f"Unknown app tool: {name}")
    except ApiError as exc:
        return _err(str(exc), {"ok": False, "error": str(exc)})


def _open_launcher(path: str, flags: int) -> int:
    """Create the file containing the local bearer URL with private access from the start."""
    if os.name != "nt":
        return os.open(path, flags, 0o600)

    import msvcrt
    import win32api
    import win32con
    import win32file
    import win32security

    with closing(win32security.OpenProcessToken(win32api.GetCurrentProcess(), win32con.TOKEN_QUERY)) as token:
        user, _ = win32security.GetTokenInformation(token, win32security.TokenUser)
        sid = win32security.ConvertSidToStringSid(user)
    # Protect the DACL against inheritance and grant access only to the current user.
    attributes = win32security.SECURITY_ATTRIBUTES()
    attributes.bInheritHandle = False
    attributes.SECURITY_DESCRIPTOR = win32security.ConvertStringSecurityDescriptorToSecurityDescriptor(
        f"D:P(A;;FA;;;{sid})", win32security.SDDL_REVISION_1
    )
    handle = win32file.CreateFile(
        path, win32file.GENERIC_WRITE, 0, attributes, win32file.CREATE_NEW, win32file.FILE_ATTRIBUTE_NORMAL, None
    )
    try:
        fd = msvcrt.open_osfhandle(int(handle), os.O_WRONLY | os.O_BINARY | os.O_NOINHERIT)
    except BaseException:
        handle.Close()
        os.unlink(path)
        raise
    handle.Detach()  # The file descriptor now owns the handle.
    return fd


class CompanionUiServer:
    """Thread-safe localhost-only companion UI server sharing a GeneCodeStore."""

    def __init__(
        self,
        store: GeneCodeStore,
        load_html: Callable[[], str],
        *,
        host: str = "127.0.0.1",
        port: int = 0,
        auto_open: bool = False,
        panel: bool = False,
    ) -> None:
        self._store = store
        self._load_html = load_html
        self._token = secrets.token_urlsafe(24)
        self._panel = panel
        self._auto_open = auto_open and not panel
        self._last_client_seen = 0.0
        self._lock = threading.Lock()
        self._httpd: ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None
        if host != "127.0.0.1":
            raise ValueError("Companion must use IPv4 loopback.")
        self.launch_path = store._data_dir / f"editor-{os.getpid()}-{secrets.token_hex(4)}.url"
        self._host = host
        self._port = port

    @property
    def token(self) -> str:
        return self._token

    @property
    def url(self) -> str:
        if self._httpd is None:
            raise RuntimeError("CompanionUiServer has not been started.")
        actual_port = self._httpd.server_address[1]
        base = f"http://{self._host}:{actual_port}"
        if self._panel:
            return f"{base}/panel#t={self._token}"
        return f"{base}/?t={self._token}"

    def idle_seconds(self) -> float:
        return time.monotonic() - self._last_client_seen

    def start(self) -> str:
        with self._lock:
            if self._httpd is not None:
                return self.url

            outer = self

            class Handler(BaseHTTPRequestHandler):
                def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                    return  # Keep stdio MCP stdout/stderr completely quiet

                def _valid_token(self, provided: str | None) -> bool:
                    return bool(provided) and hmac.compare_digest(provided, outer._token)

                def _send_json(self, status: int, body: dict[str, Any]) -> None:
                    raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
                    self.send_response(status)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)

                def do_GET(self) -> None:  # noqa: N802
                    parsed = urllib.parse.urlsplit(self.path)
                    qs = urllib.parse.parse_qs(parsed.query)
                    if parsed.path == "/favicon.ico":
                        self.send_response(204)
                        self.end_headers()
                        return
                    shell = outer._panel and parsed.path == "/panel"
                    tok = self.headers.get("X-GeneCode-Token")
                    if not outer._panel:
                        tok = tok or (qs.get("t") or [None])[0]
                    if not shell and not self._valid_token(tok):
                        self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Invalid companion token."})
                        return
                    if shell or (not outer._panel and parsed.path in ("/", "/index.html")):
                        body = _host_shell_html(None if shell else outer._token).encode("utf-8")
                        self.send_response(HTTPStatus.OK)
                        self.send_header("Content-Type", "text/html; charset=utf-8")
                        self.send_header("Referrer-Policy", "no-referrer")
                        self.send_header("X-Frame-Options", "DENY")
                        self.send_header("Cache-Control", "no-store")
                        self.send_header("Content-Length", str(len(body)))
                        self.end_headers()
                        self.wfile.write(body)
                        return
                    if parsed.path == "/app.html":
                        body = outer._load_html().encode("utf-8")
                        self.send_response(HTTPStatus.OK)
                        self.send_header("Content-Type", "text/html; charset=utf-8")
                        self.send_header("Referrer-Policy", "no-referrer")
                        self.send_header("X-Frame-Options", "DENY")
                        self.send_header("Cache-Control", "no-store")
                        self.send_header("Content-Length", str(len(body)))
                        self.end_headers()
                        self.wfile.write(body)
                        return
                    self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found"})

                def do_POST(self) -> None:  # noqa: N802
                    if self.path != "/api/mcp-tool":
                        self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found"})
                        return
                    tok = self.headers.get("X-GeneCode-Token")
                    if not self._valid_token(tok):
                        self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Invalid companion token."})
                        return
                    try:
                        length = int(self.headers.get("Content-Length") or "0")
                        if length <= 0 or length > 20 * 1024 * 1024:
                            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid payload size."})
                            return
                        payload = json.loads(self.rfile.read(length).decode("utf-8"))
                        name = str(payload.get("name") or "")
                        arguments = payload.get("arguments") or {}
                        if not isinstance(arguments, dict):
                            raise ValueError("arguments must be an object.")
                        outer._last_client_seen = time.monotonic()
                        if outer._store.workspace and name == "app_poll_updates":
                            outer._store.workspace.heartbeat(time.time(), touch=True)
                        result = _execute_app_tool(outer._store, name, arguments)
                        self._send_json(HTTPStatus.OK, result)
                    except PermissionError as exc:
                        self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": str(exc)})
                    except Exception as exc:
                        self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})

            httpd = ThreadingHTTPServer((self._host, self._port), Handler)
            httpd.daemon_threads = True
            self._httpd = httpd
            created = False
            try:
                with open(self.launch_path, "x", encoding="ascii", opener=_open_launcher) as f:
                    created = True
                    f.write(self.url + "\n")
                self._last_client_seen = time.monotonic() if self._panel else 0.0
                self._thread = threading.Thread(target=httpd.serve_forever, name="genecode-companion-ui", daemon=True)
                self._thread.start()
            except BaseException:
                httpd.server_close()
                self._httpd = self._thread = None
                if created:
                    self.launch_path.unlink(missing_ok=True)
                raise
            return self.url

    def ensure_opened(self) -> str:
        """Start the companion server and optionally open the browser if no UI tab is actively polling."""
        url = self.start()
        if self._store.workspace and self._store.workspace.heartbeat(time.time(), touch=False):
            return url
        if self._auto_open and (time.monotonic() - self._last_client_seen) > 3.5:
            try:
                webbrowser.open(url, new=2)
            except Exception:
                pass
        return url

    def stop(self) -> None:
        with self._lock:
            if self._httpd is not None:
                self.launch_path.unlink(missing_ok=True)
                self._httpd.shutdown()
                self._httpd.server_close()
                self._httpd = None
                self._thread = None
