"""GeneCode MCP App Server (SEP-1865 / @modelcontextprotocol/ext-apps + Antigravity side-pane entrypoints).

Exposes:
- UI resource `ui://genecode/app.html` (`text/html;profile=mcp-app`)
- Model-visible tools for opening/reading sequences, proposing verified patches,
  controlling editor view/focus/primers, deterministic molecular design, and checks
- App-only tools (`visibility: ["app"]`) for human-confirmed patch commit, rollback,
  manual edit sync, trusted-root file I/O, and large-sequence loading. Native
  Apps require host enforcement. Companion omits UI tools from MCP entirely.
"""
from __future__ import annotations

import atexit
import json
import os
import time
import uuid
from pathlib import Path
from typing import Any, Literal

from mcp import types
from mcp.server.mcpserver import MCPServer

from . import __version__
from .language import language_settings, localize_html
from .bio import (
    design_cloning_response,
    design_mutagenesis_response,
    design_rt_batch_response,
    design_rt_response,
    design_sgrna_response,
    design_sirna_response,
    resolve_rt_target_response,
    resolve_sgrna_target_response,
    resolve_sirna_target_response,
    scan_restriction_sites_response,
)
from .checks import (
    check_rt_specificity_response,
    check_sgrna_offtarget_response,
    check_sirna_offtarget_response,
)
from .companion_http import CompanionUiServer
from .primer_tm import primer_annotation_tm
from .schemas import ApiError
from .store import GeneCodeStore, parse_text_to_canonical_document
from .verify import (
    SEQUENCE_BOUNDARY,
    normalize_sequence,
    resolve_interval,
    reverse_complement,
)

APP_URI = "ui://genecode/app.html"
# Codex caches UI resources between openings. A release needs a distinct key.
CODEX_APP_URI = f"ui://genecode/{__version__}/app.html"

UI_PANE_META: dict[str, Any] = {
    "ui": {"resourceUri": APP_URI},
    "openai/outputTemplate": APP_URI,
    "com.google.antigravity/ui": {
        "entrypoints": [
            {"type": "aux_pane", "title": "GeneCode", "hideFloatingComposer": True},
        ]
    },
}

# WorkBuddy defaults to an inline chat card. Its desktop host reads this
# extension on the tool definition before opening the ui:// resource.
WORKBUDDY_PANE_META: dict[str, Any] = {
    "ui": {"resourceUri": APP_URI},
    "ui/resourceUri": APP_URI,
    "workbuddy": {"ui": {"launchSurface": "panel"}},
}

# Codex Desktop's conversation tab and model-triggered panel use the same UI.
CODEX_PANE_META: dict[str, Any] = {
    "ui": {"resourceUri": CODEX_APP_URI},
    "openai/outputTemplate": CODEX_APP_URI,
    "openai/ui": {"entrypoints": [{"type": "thread"}], "preferredModelDisplayMode": "fullscreen"},
}

APP_ONLY_META: dict[str, Any] = {
    "ui": {"visibility": ["app"]},
}

_FALLBACK_HTML = """<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>GeneCode MCP App</title></head>
<body style="font-family:system-ui,sans-serif;padding:24px;">
  <h2>GeneCode UI bundle not built yet</h2>
  <p>Run <code>npm --prefix ui run build:mcp-app</code> to build <code>server/genecode_mcp/ui_dist/app.html</code>.</p>
</body>
</html>
"""


def _load_app_html(app_html_override: Path | None = None) -> str:
    env_path = os.environ.get("GENECODE_APP_HTML")
    candidates = [
        app_html_override,
        Path(env_path).expanduser().resolve() if env_path else None,
        Path(__file__).resolve().parent / "ui_dist" / "app.html",
    ]
    for path in candidates:
        if path and path.exists() and path.is_file():
            return localize_html(path.read_text(encoding="utf-8"))
    return _FALLBACK_HTML


def _tool_result(summary_text: str, structured: dict[str, Any], *, is_error: bool = False) -> types.CallToolResult:
    return types.CallToolResult(
        content=[types.TextContent(type="text", text=summary_text)],
        structured_content=structured,
        is_error=is_error,
    )


def _env_truthy(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in ("1", "true", "yes", "on")


def create_server(
    *,
    trusted_roots: list[str | Path] | None = None,
    data_dir: Path | None = None,
    app_html: Path | None = None,
    companion_ui: bool | None = None,
    auto_open_browser: bool | None = None,
    companion_port: int | None = None,
    shared: bool = False,
    panel: str | None = None,
    codex_app: bool = False,
) -> tuple[MCPServer, GeneCodeStore]:
    if codex_app and panel != "codex":
        raise ValueError("Native Codex Apps require --panel codex.")
    store = GeneCodeStore(trusted_roots=trusted_roots, data_dir=data_dir, shared=shared)
    use_companion = _env_truthy("GENECODE_COMPANION_UI") if companion_ui is None else bool(companion_ui)
    use_auto_open = _env_truthy("GENECODE_OPEN_BROWSER") if auto_open_browser is None else bool(auto_open_browser)
    env_port_raw = os.environ.get("GENECODE_COMPANION_PORT", "").strip()
    resolved_port = int(env_port_raw) if companion_port is None and env_port_raw.isdigit() else int(companion_port or 0)

    companion: CompanionUiServer | None = None
    # WorkBuddy Desktop hosts ui:// resources and routes app-only calls natively.
    workbuddy = panel == "workbuddy"
    if not workbuddy and (use_companion or panel):
        companion = CompanionUiServer(
            store,
            lambda: _load_app_html(app_html),
            port=resolved_port,
            auto_open=use_auto_open,
            panel=bool(panel),
        )
        atexit.register(companion.stop)
    store.companion_server = companion

    trace_enabled = _env_truthy("GENECODE_TRACE")
    trace_path = store._data_dir / "mcp_trace.log"

    def _trace(event: str, detail: str = "") -> None:
        if not trace_enabled:
            return
        try:
            with trace_path.open("a", encoding="utf-8") as fh:
                fh.write(f"{time.strftime('%H:%M:%S')} {event} {detail}\n")
        except OSError:
            pass

    _trace("server.start", f"pid={os.getpid()} roots={store.trusted_roots}")
    mcp = MCPServer(
        name="genecode",
        title="GeneCode Molecular Design Studio",
        instructions=(
            "GeneCode is a deterministic molecular biology engine paired with an interactive "
            "plasmid/sequence editor MCP App. Always use 0-based half-open [start, end) coordinates "
            "internally, read the latest document baseHash (fnv1a64-v1:...) before proposing edits, "
            "and use genecode_propose_patch so the user previews and confirms every sequence change "
            "in the GeneCode editor. For a quoted GeneCode selection (引用选区), use "
            "genecode_read_state(reference_id='latest') or the supplied reference ID. "
            "Never substitute a live selection for a stale or missing reference."
            + (" Codex Desktop: use genecode_open for the native GeneCode conversation panel. "
               "Use the reference_id attached to a draft exactly. Never use latest when an ID was supplied. "
               "Open the browser fallback only if the native panel is unavailable." if codex_app else "")
            + (" In Codex Desktop, display the editor with open_in_codex in this thread's right pane "
               "whenever a result requests a panel. Keep its launch URL private." if panel == "codex" and not codex_app else "")
            + (" In WorkBuddy, call genecode_open to display the GeneCode MCP App in the right panel. "
               "Do not use a browser, file preview, shell or clipboard to open it. For a draft quote "
               "read the exact reference_id shown. Never replace an expired ID with latest." if workbuddy else "")
        ),
        version=__version__,
    )

    app_uri = CODEX_APP_URI if codex_app else APP_URI

    @mcp.resource(
        app_uri,
        name="GeneCode Sequence & Plasmid Editor",
        description="Interactive circular/linear sequence editor, feature map, restriction viewer, and patch confirmation workbench.",
        mime_type="text/html;profile=mcp-app",
        meta={
            "ui": {"prefersBorder": False},
            **({"openai/ui": {"preferredDisplayMode": "fullscreen",
                              "availableDisplayModes": ["fullscreen", "inline"]}} if codex_app else {}),
        },
    )
    def genecode_app_html() -> str:
        html = _load_app_html(app_html)
        if codex_app:
            # Mark only the native ui:// resource, never the localhost fallback.
            html = html.replace("<head>", '<head><meta name="genecode-host" content="codex">', 1)
        _trace("resource.read", f"uri={app_uri} bytes={len(html.encode('utf-8'))}")
        return html

    def _editor_link(text: str, payload: dict[str, Any]) -> str:
        if workbuddy:
            payload["panel"] = {"host": "workbuddy", "placement": "right", "resourceUri": APP_URI}
            return text
        if companion is None:
            return text
        if panel == "deepseek":
            payload["panel"] = {"host": panel, "placement": "right", "tab": "genecode"}
            return text + "\nUse the GeneCode tab in the DeepSeek Harness right sidebar."
        companion.ensure_opened()
        if panel == "codex":
            payload["panel"] = {"host": panel, "placement": "right", "launcherPath": str(companion.launch_path)}
            if codex_app:
                payload["panel"]["resourceUri"] = app_uri
                return text + (
                    "\nUse GeneCode's native conversation panel. Only if no MCP App opens, use the "
                    "private launcherPath with open_in_codex placement=right for browser-only reading. "
                    "Never display the private URL."
                )
            return text + (
                "\nCodex Desktop: open GeneCode in this thread's RIGHT panel. In one functions.exec call, "
                "read the private launcher file via tools.exec_command and pass output.trim() directly to "
                "tools.mcp__codex_app__open_in_codex({placement:'right',target:{type:'browser',url}}). "
                "Never print the URL, show the token, or start a system browser. Reuse an already visible editor. "
                f"Private launcher file: {companion.launch_path}"
            )
        if use_auto_open:
            return text + "\nLocal GeneCode editor requested. Check the browser for the live document."
        return text + "\nLocal editor ready. Use the private editor launcher on this machine."

    def _inactive_target(doc_id: str | None) -> types.CallToolResult | None:
        if (companion is None and not workbuddy) or not doc_id:
            return None
        active = store.get_document()
        if active and active.doc_id != doc_id:
            return _tool_result(
                "Target is not the active document. Ask the user to activate the intended "
                "tab and read its state again before retrying.",
                {"ok": False, "error": "inactive_document", "docId": doc_id},
                is_error=True,
            )
        return None

    # ── Model-visible tools ──────────────────────────────────────────────────

    @mcp.tool(
        name="genecode_open",
        title="Open GeneCode Editor",
        description=(
            "Open the GeneCode interactive plasmid/sequence editor in the side pane. "
            "All arguments are optional: calling with {} opens the active document (or loads the bundled pUC19 demo plasmid). "
            "Provide `path` to open a GenBank, FASTA or SnapGene (.dna) file from trusted roots, "
            "`raw_text` to parse GenBank/FASTA text, "
            "or `sequence` (+ optional `name`, `circular`, `features`) to load a construct directly."
        ),
        meta=(CODEX_PANE_META if codex_app else WORKBUDDY_PANE_META if workbuddy
              else UI_PANE_META if companion is None else None),
        structured_output=False,
    )
    def genecode_open(
        path: str | None = None,
        raw_text: str | None = None,
        name: str | None = None,
        sequence: str | None = None,
        circular: bool = False,
        features: list[dict[str, Any]] | None = None,
        load_demo: bool = False,
    ) -> types.CallToolResult:
        _trace("tool.genecode_open", f"path={path!r} name={name!r} load_demo={load_demo}")
        try:
            if path:
                rec = store.open_file(path)
            elif raw_text:
                doc = parse_text_to_canonical_document(raw_text, fallback_name=name or "Imported Sequence")
                rec = store.create_or_activate_document(doc, summary=f"Parsed {doc['name']}", source="agent")
            elif sequence:
                clean_seq = normalize_sequence(sequence)
                if not clean_seq:
                    raise ApiError("sequence must contain at least one valid base.")
                rec = store.create_or_activate_document(
                    {
                        "name": name or "Untitled Construct",
                        "sequence": clean_seq,
                        "circular": bool(circular),
                        "features": features or [],
                    },
                    summary=f"Created {name or 'Untitled Construct'}",
                    source="agent",
                )
            elif load_demo:
                rec = store.open_demo_plasmid()
            else:
                rec = store.get_document() or store.open_demo_plasmid()

            summary = store.compact_document_summary(rec)
            pending = store.get_pending_patch(rec.doc_id)
            payload = {
                "ok": True,
                "action": "open_document",
                "requestId": f"open-{uuid.uuid4().hex[:8]}",
                "trustedRoots": store.trusted_roots,
                "documents": store.list_documents(),
                "pendingPatch": {
                    "requestId": pending.request_id,
                    "patch": pending.patch,
                    "verification": {k: v for k, v in pending.verification.items() if k != "resultingDocument"},
                }
                if pending
                else None,
                **summary,
            }
            if workbuddy or codex_app:
                # Resolve paths and the document inside the app, never in the opening message.
                payload = {key: payload[key] for key in (
                    "ok", "action", "requestId", "docId", "baseHash", "name", "length", "circular"
                )}
            topo = "circular" if rec.document["circular"] else "linear"
            text = (
                f"Opened '{rec.document['name']}' in GeneCode (docId={rec.doc_id}, {len(rec.document['sequence'])} bp, {topo}, "
                f"{len(rec.document['features'])} features, baseHash={rec.base_hash})."
            )
            return _tool_result(_editor_link(text, payload), payload)
        except ApiError as exc:
            return _tool_result(f"Failed to open document: {exc}", {"ok": False, "error": str(exc)}, is_error=True)

    @mcp.tool(
        name="genecode_read_state",
        title="Read GeneCode Document State",
        description=(
            "For a quoted selection use reference_id='latest' or its ref- ID. Use reference_offset to continue. "
            "Read the live canonical document state in GeneCode: baseHash (fnv1a64-v1:...), length, topology, "
            "features (feature_offset=0 for the first 20 complete entries), current user selection, UI view/translation mode, "
            "and optionally an exact subsequence slice [slice_start, slice_end) (with circular origin wrapping supported)."
        ),
        structured_output=False,
    )
    def genecode_read_state(
        doc_id: str | None = None,
        slice_start: int | None = None,
        slice_end: int | None = None,
        include_reverse_complement: bool = False,
        reference_id: str | None = None,
        reference_offset: int = 0,
        feature_offset: int | None = None,
    ) -> types.CallToolResult:
        if reference_id is not None:
            try:
                ref = store.reference(reference_id, reference_offset)
            except ApiError as exc:
                return _tool_result(str(exc), {"ok": False, "error": "invalid_offset"}, is_error=True)
            if not ref or (doc_id and doc_id != ref["docId"]):
                return _tool_result("Missing or replaced reference. Ask the user to quote again.",
                                    {"ok": False, "error": "reference_unavailable"}, is_error=True)
            text = (f"GeneCode quote {ref['referenceId']} docId={ref['docId']} versionId={ref['versionId']} "
                    f"baseHash={ref['baseHash']} [{ref['start']}, {ref['end']}) "
                    f"({ref['length']} bp, wrapsOrigin={ref['wrapsOrigin']}, stale={ref['stale']}, active={ref['active']}) "
                    f"offset={reference_offset}: {ref['sequence']}")
            if ref["nextOffset"] is not None:
                text += f"\nTruncated. Continue with reference_id={ref['referenceId']}, reference_offset={ref['nextOffset']}."
            if ref["stale"]:
                text += "\nHistorical selection only. Re-read the live document before editing."
            return _tool_result(text, {"ok": True, "reference": ref, "coordinateSystem": "zero_based_half_open"})
        rec = store.get_document(doc_id)
        if rec is None:
            return _tool_result(
                "No document is currently open in GeneCode. Call genecode_open first.",
                {"ok": False, "error": "no_active_document", "documents": store.list_documents()},
                is_error=True,
            )
        summary = store.compact_document_summary(rec, include_sequence_limit=0)
        slice_info = None
        if slice_start is not None and slice_end is not None:
            resolved = resolve_interval(
                rec.document["sequence"],
                slice_start,
                slice_end,
                circular=rec.document["circular"],
            )
            if not resolved.get("ok"):
                return _tool_result(
                    f"Invalid slice [{slice_start}, {slice_end}): {resolved.get('reason')}",
                    {"ok": False, "error": resolved.get("reason"), **summary},
                    is_error=True,
                )
            slice_info = dict(resolved)
            if include_reverse_complement:
                slice_info["reverseComplement"] = reverse_complement(resolved["sequence"])
        pending = store.get_pending_patch(rec.doc_id)
        sel_summary = store.describe_selection(rec)
        payload = {
            "ok": True,
            "coordinateSystem": "zero_based_half_open",
            "slice": slice_info,
            "selectionSummary": sel_summary,
            "commandStatus": store.command_status(rec.doc_id),
            "pendingPatch": {
                "requestId": pending.request_id,
                "status": pending.status,
                "title": pending.patch.get("title"),
                "detail": pending.detail,
            }
            if pending
            else None,
            "documents": store.list_documents(),
            **summary,
        }
        sel_str = (
            f"[{sel_summary['start']}, {sel_summary['end']}) ({sel_summary['length']} bp, GC {sel_summary['gcPercent']}%)"
            if sel_summary
            else "none"
        )
        text = (
            f"Document '{rec.document['name']}' (docId={rec.doc_id}, {len(rec.document['sequence'])} bp, "
            f"{'circular' if rec.document['circular'] else 'linear'}, {len(rec.document['features'])} features, "
            f"selection={sel_str}, baseHash={rec.base_hash})."
        )
        if feature_offset is None and rec.document["features"]:
            text += "\nUse feature_offset=0 for the first 20 full annotations."
        if feature_offset is not None:
            if feature_offset < 0:
                return _tool_result("Invalid feature offset.", {"ok": False}, is_error=True)
            page = rec.document["features"][feature_offset:feature_offset + 20]
            payload["features"] = page
            text += "\nFeatures (data): " + json.dumps(page, ensure_ascii=False)
            if feature_offset + len(page) < len(rec.document["features"]):
                text += f"\nContinue with feature_offset={feature_offset + len(page)}."
        if payload["commandStatus"]:
            text += "\nEditor commands: " + json.dumps(payload["commandStatus"])
        if sel_summary and sel_summary["overlappingFeatures"]:
            feat_names = ", ".join(f"{f['name']} ({f['type']})" for f in sel_summary["overlappingFeatures"][:6])
            text += f"\nSelected features: {feat_names}"
        if slice_info:
            excerpt = slice_info["sequence"][:200]
            text += f"\nSlice [{slice_start}, {slice_end}) ({slice_info['length']} bp): {excerpt}"
            if len(excerpt) < slice_info["length"]:
                next_start = (slice_start + len(excerpt)) % len(rec.document["sequence"])
                text += (
                    f"\nText truncated ({len(excerpt)}/{slice_info['length']} bp shown). "
                    f"Continue with doc_id={rec.doc_id}, slice_start={next_start}, "
                    f"slice_end={slice_end}. Check that baseHash is unchanged."
                )
        return _tool_result(text, payload)

    @mcp.tool(
        name="genecode_propose_patch",
        title="Propose Sequence Patch (Preview & Confirm)",
        description=(
            "Validate and queue a structured SequencePatch (schemaVersion=1) for human preview and confirmation in the GeneCode side pane. "
            "NEVER mutates the sequence directly — the user must click Confirm in the editor. "
            "Requires exact `baseHash` (`fnv1a64-v1:...` from genecode_read_state) and 0-based half-open coordinates. "
            "Operations use `kind`: 'insert' (position, sequence), 'delete' (start, end, expectedSequence), "
            "'replace' (start, end, expectedSequence, sequence), 'add_feature' (feature), 'remove_feature' (featureId). "
            "Every operation requires non-empty `id` and `reason`."
        ),
        structured_output=False,
    )
    def genecode_propose_patch(
        title: str,
        summary: str,
        base_hash: str,
        operations: list[dict[str, Any]],
        doc_id: str | None = None,
    ) -> types.CallToolResult:
        if error := _inactive_target(doc_id):
            return error
        _trace("tool.genecode_propose_patch", f"title={title!r} ops={len(operations)}")
        try:
            patch = {
                "schemaVersion": 1,
                "id": f"patch-{uuid.uuid4().hex[:8]}",
                "title": title,
                "summary": summary,
                "baseHash": base_hash,
                "operations": operations,
            }
            record = store.propose_patch(patch, doc_id=doc_id)
            ver = record.verification
            rec = store.get_document(record.doc_id)
            assert rec is not None
            public_ver = {k: v for k, v in ver.items() if k != "resultingDocument"}
            if not ver["ok"]:
                return _tool_result(
                    f"Patch rejected by independent verifier: {'; '.join(ver['errors'])}",
                    {
                        "ok": False,
                        "action": "patch_rejected",
                        "requestId": record.request_id,
                        "docId": record.doc_id,
                        "verification": public_ver,
                    },
                    is_error=True,
                )
            doc_summary = store.compact_document_summary(rec)
            # Compute a focus hint for the first sequence operation so the editor jumps right to the diff
            focus_range = None
            for op in record.patch.get("operations") or []:
                if not isinstance(op, dict):
                    continue
                if isinstance(op.get("start"), int) and isinstance(op.get("end"), int) and op["end"] > op["start"]:
                    focus_range = {"start": op["start"], "end": op["end"]}
                    break
                if isinstance(op.get("position"), int):
                    pos = op["position"]
                    focus_range = {"start": max(0, pos - 3), "end": min(len(rec.document["sequence"]), pos + 3)}
                    break
            payload = {
                "ok": True,
                "action": "propose_patch",
                "requestId": record.request_id,
                "patch": record.patch,
                "verification": public_ver,
                "focusRange": focus_range,
                "boundary": SEQUENCE_BOUNDARY,
                **doc_summary,
            }
            text = (
                f"Patch '{title}' passed independent verification ({ver['beforeLength']} -> {ver['afterLength']} bp, "
                f"{ver['operationCount']} op(s), requestId={record.request_id}). "
                "Queued for human preview and confirmation. Awaiting approval."
            )
            return _tool_result(_editor_link(text, payload), payload)
        except ApiError as exc:
            return _tool_result(f"Failed to propose patch: {exc}", {"ok": False, "error": str(exc)}, is_error=True)

    @mcp.tool(
        name="genecode_view",
        title="Drive GeneCode Editor View & Focus",
        description=(
            "Control the open GeneCode side-pane editor without mutating DNA: "
            "switch view (`map`, `sequence`, `both`), focus/highlight a 0-based half-open range (`focus_start`, `focus_end`), "
            "change amino-acid translation overlay (`cds`, `off`, `frame1`, `forward`, `six`), "
            "or attach a primer visualization annotation (`add_primer`)."
        ),
        structured_output=False,
    )
    def genecode_view(
        view: Literal["map", "sequence", "both"] | None = None,
        focus_start: int | None = None,
        focus_end: int | None = None,
        wraps_origin: bool = False,
        clear_focus: bool = False,
        translation: Literal["cds", "off", "frame1", "forward", "six"] | None = None,
        add_primer: dict[str, Any] | None = None,
        doc_id: str | None = None,
    ) -> types.CallToolResult:
        rec = store.get_document(doc_id)
        if rec is None:
            return _tool_result("No open document in GeneCode.", {"ok": False, "error": "no_active_document"}, is_error=True)

        if error := _inactive_target(doc_id):
            return error
        commands: list[dict[str, Any]] = []
        if view:
            commands.append({"command": "view", "args": {"view": view}})
        if clear_focus:
            commands.append({"command": "clearFocus", "args": {}})
        elif focus_start is not None and focus_end is not None:
            commands.append({
                "command": "focus",
                "args": {"start": focus_start, "end": focus_end, **({"wrapsOrigin": True} if wraps_origin else {})},
            })
        if translation:
            commands.append({"command": "translation", "args": {"mode": translation}})
        if add_primer:
            commands.append({"command": "addPrimer", "args": add_primer})
        if not commands:
            return _tool_result(
                "Specify at least one of view, focus_start/focus_end, clear_focus, translation, or add_primer.",
                {"ok": False, "error": "no_command_specified"},
                is_error=True,
            )
        req_id = f"cmd-{uuid.uuid4().hex[:8]}"
        try:
            rev = store.enqueue_ui_commands(rec.doc_id, req_id, commands, expected_hash=rec.base_hash)
        except ApiError as exc:
            return _tool_result(str(exc), {"ok": False, "error": "target_changed"}, is_error=True)
        summary = store.compact_document_summary(rec)
        payload = {
            "ok": True,
            "action": "editor_commands",
            "requestId": req_id,
            "uiRevision": rev,
            "commands": commands,
            **summary,
        }
        names = ", ".join(c["command"] for c in commands)
        text = f"Queued GeneCode editor command(s); check commandStatus with genecode_read_state: {names} (requestId={req_id})."
        return _tool_result(_editor_link(text, payload), payload)

    @mcp.tool(
        name="genecode_design",
        title="Deterministic Molecular Design Engine",
        description=(
            "Run GeneCode's deterministic molecular biology design engine (zero LLM). "
            "`task` options: `cloning` (restriction / Gibson / Golden Gate), `mutagenesis`, "
            "`rtqpcr`, `rtqpcr_batch`, `sgrna`, `sirna`, or `scan_sites` (restriction enzyme scan). "
            "Pass task-specific parameters in `params` (if `sequence` is omitted and a document is open, "
            "the active GeneCode document sequence/topology is automatically supplied where applicable)."
        ),
        structured_output=False,
    )
    def genecode_design(
        task: Literal["cloning", "mutagenesis", "rtqpcr", "rtqpcr_batch", "sgrna", "sirna", "scan_sites"],
        params: dict[str, Any] | None = None,
        doc_id: str | None = None,
    ) -> types.CallToolResult:
        _trace("tool.genecode_design", f"task={task!r}")
        try:
            payload = dict(params or {})
            rec = store.get_document(doc_id)
            if rec is not None and not payload.get("sequence") and not payload.get("vectorSequence") and not payload.get("gene") and not payload.get("accession"):
                if task in ("scan_sites", "mutagenesis", "rtqpcr", "sgrna", "sirna"):
                    payload["sequence"] = rec.document["sequence"]
                    payload.setdefault("topology", "circular" if rec.document["circular"] else "linear")

            handlers = {
                "cloning": design_cloning_response,
                "mutagenesis": design_mutagenesis_response,
                "rtqpcr": design_rt_response,
                "rtqpcr_batch": design_rt_batch_response,
                "sgrna": design_sgrna_response,
                "sirna": design_sirna_response,
                "scan_sites": scan_restriction_sites_response,
            }
            result = handlers[task](payload)
            result["task"] = task
            result["boundary"] = SEQUENCE_BOUNDARY
            if task in ("cloning", "mutagenesis", "rtqpcr", "rtqpcr_batch"):
                result.setdefault("tm_note", "Engine Tm uses standard buffer assumptions; verify annealing Tm with your polymerase vendor calculator for high-fidelity enzymes.")
            msgs = result.get("messages") or []
            if isinstance(msgs, list) and msgs:
                summary = f"Completed deterministic `{task}` design:\n" + "\n".join(f"- {m}" for m in msgs[:8])
            else:
                count = len(result.get("results") or [])
                summary = f"Completed deterministic `{task}` design ({count} candidate(s)). Full structured output returned."
            return _tool_result(summary, {"ok": True, **result})
        except ApiError as exc:
            return _tool_result(f"Design `{task}` failed: {exc}", {"ok": False, "task": task, "error": str(exc)}, is_error=True)

    @mcp.tool(
        name="genecode_check",
        title="Deterministic Specificity, Off-Target & Primer Tm Check",
        description=(
            "Run deterministic biological verification: `rtqpcr_specificity` (NCBI BLAST nt), "
            "`sgrna_offtarget` (local background genome or NCBI BLAST nt), "
            "`sirna_offtarget` (NCBI BLAST RefSeq RNA), `primer_tm` (SantaLucia 1998 + Primer3 divalent salt correction), "
            "or `resolve_target` (resolve gene/transcript targets for rtqpcr/sgrna/sirna)."
        ),
        structured_output=False,
    )
    def genecode_check(
        check_type: Literal["rtqpcr_specificity", "sgrna_offtarget", "sirna_offtarget", "primer_tm", "resolve_target"],
        params: dict[str, Any],
        text_offset: int = 0,
    ) -> types.CallToolResult:
        _trace("tool.genecode_check", f"check_type={check_type!r}")
        try:
            payload = dict(params or {})
            if check_type == "rtqpcr_specificity":
                result = check_rt_specificity_response(payload)
            elif check_type == "sgrna_offtarget":
                result = check_sgrna_offtarget_response(payload)
            elif check_type == "sirna_offtarget":
                result = check_sirna_offtarget_response(payload)
            elif check_type == "primer_tm":
                result = primer_annotation_tm(payload)
            elif check_type == "resolve_target":
                mode = str(payload.get("workspace") or payload.get("mode") or "rtqpcr").lower()
                if mode == "sgrna":
                    result = resolve_sgrna_target_response(payload)
                elif mode == "sirna":
                    result = resolve_sirna_target_response(payload)
                else:
                    result = resolve_rt_target_response(payload)
            else:
                raise ApiError(f"Unsupported check_type: {check_type}")
            result["checkType"] = check_type
            result["boundary"] = SEQUENCE_BOUNDARY
            data = json.dumps(result, ensure_ascii=False)
            start = max(0, text_offset)
            text = f"Completed `{check_type}` check. Result data [{start}, {min(len(data), start + 2000)})/{len(data)}: " + data[start:start + 2000]
            if start + 2000 < len(data):
                text += f"\nTruncated. Same inputs with text_offset={start + 2000} continue the result."
            return _tool_result(text, {"ok": True, **result})
        except ApiError as exc:
            return _tool_result(f"Check `{check_type}` failed: {exc}", {"ok": False, "checkType": check_type, "error": str(exc)}, is_error=True)

    @mcp.tool(
        name="genecode_versions",
        title="List GeneCode Document Versions",
        description="List immutable version snapshots for the active (or specified) GeneCode document. Rollback requires user confirmation inside the GeneCode UI.",
        structured_output=False,
    )
    def genecode_versions(doc_id: str | None = None, offset: int = 0) -> types.CallToolResult:
        rec = store.get_document(doc_id)
        if rec is None:
            return _tool_result("No open document.", {"ok": False, "error": "no_active_document"}, is_error=True)
        versions = store.version_summary(rec.doc_id)
        text = f"Document '{rec.document['name']}' has {len(versions)} saved version(s). Latest: {versions[0]['versionId'] if versions else 'none'}."
        offset = max(0, offset)
        text += "\n" + json.dumps(versions[offset:offset + 10], ensure_ascii=False)
        if offset + 10 < len(versions):
            text += f"\nContinue with offset={offset + 10}."
        return _tool_result(text, {"ok": True, "docId": rec.doc_id, "versions": versions})

    # Companion UI uses its own HTTP handlers. Never register those extra tools
    # with a generic client that might ignore the Apps visibility metadata.
    if companion is not None and not codex_app:
        return mcp, store

    # ── App-only tools (visibility: ["app"] — hidden from model) ─────────────

    @mcp.tool(name="app_pin_selection", meta=APP_ONLY_META, structured_output=False)
    def app_pin_selection(
        doc_id: str, base_hash: str, selection: dict[str, Any] | None = None,
    ) -> types.CallToolResult:
        """App-only: pin an explicit quote of the visible document and version."""
        try:
            ref = store.pin_selection(doc_id, base_hash, selection)
            return _tool_result("Pinned reference.", {
                "ok": True, "reference": ref, "shared": bool(store.workspace),
            })
        except ApiError as exc:
            return _tool_result(str(exc), {"ok": False, "error": str(exc)}, is_error=True)

    @mcp.tool(name="app_clear_reference", meta=APP_ONLY_META, structured_output=False)
    def app_clear_reference(reference_id: str) -> types.CallToolResult:
        """App-only: clear the displayed quote if it is still current."""
        try:
            store.clear_reference(reference_id)
            return _tool_result("Cleared reference.", {"ok": True})
        except ApiError as exc:
            return _tool_result(str(exc), {"ok": False, "error": str(exc)}, is_error=True)

    @mcp.tool(name="app_ack_command", meta=APP_ONLY_META, structured_output=False)
    def app_ack_command(request_id: str, doc_id: str, base_hash: str) -> types.CallToolResult:
        """App-only: acknowledge a view change on the intended document and version."""
        try:
            store.acknowledge(request_id, doc_id, base_hash)
            return _tool_result("Acknowledged.", {"ok": True})
        except ApiError as exc:
            return _tool_result(str(exc), {"ok": False, "error": str(exc)}, is_error=True)

    @mcp.tool(
        name="app_get_document",
        description="App-only: load full canonical document, pending patch, and version history into the GeneCode UI.",
        meta=APP_ONLY_META,
        structured_output=False,
    )
    def app_get_document(doc_id: str | None = None) -> types.CallToolResult:
        _trace("tool.app_get_document", f"doc_id={doc_id!r}")
        rec = store.get_document(doc_id)
        if rec is None and doc_id:
            return _tool_result("Unknown document.", {"ok": False}, is_error=True)
        if rec is None:
            rec = store.open_demo_plasmid()
        pending = store.get_pending_patch(rec.doc_id)
        payload = {
            "ok": True,
            "docId": rec.doc_id,
            "document": rec.document,
            "reference": store.reference(),
            "shared": bool(store.workspace),
            "baseHash": rec.base_hash,
            "filePath": rec.file_path,
            "dirty": rec.dirty,
            "selection": rec.selection,
            "editorUi": rec.editor_ui,
            "versions": store.version_summary(rec.doc_id),
            "documents": store.list_documents(),
            "trustedRoots": store.trusted_roots,
            "pendingPatch": {
                "requestId": pending.request_id,
                "patch": pending.patch,
                "verification": {k: v for k, v in pending.verification.items() if k != "resultingDocument"},
            }
            if pending
            else None,
        }
        return _tool_result("Loaded document for UI.", payload)

    @mcp.tool(
        name="app_apply_patch",
        description="App-only: commit a human-confirmed pending patch after independent re-verification.",
        meta=APP_ONLY_META,
        structured_output=False,
    )
    def app_apply_patch(request_id: str, resulting_document: dict[str, Any] | None = None) -> types.CallToolResult:
        try:
            res = store.apply_confirmed_patch(request_id, resulting_document=resulting_document)
            rec = store.get_document(res["docId"])
            res["versions"] = store.version_summary(res["docId"]) if rec else []
            return _tool_result(f"Applied patch {request_id}.", res)
        except ApiError as exc:
            return _tool_result(str(exc), {"ok": False, "error": str(exc)}, is_error=True)

    @mcp.tool(
        name="app_reject_patch",
        description="App-only: mark a pending patch declined or invalidated by the user.",
        meta=APP_ONLY_META,
        structured_output=False,
    )
    def app_reject_patch(request_id: str, reason: str = "Declined by user") -> types.CallToolResult:
        res = store.reject_pending_patch(request_id, reason=reason)
        return _tool_result(f"Rejected patch {request_id}.", res)

    @mcp.tool(
        name="app_sync_document",
        description="App-only: eagerly persist manual UI edits, active tab switches, selection, and view mode to the server store.",
        meta=APP_ONLY_META,
        structured_output=False,
    )
    def app_sync_document(
        doc_id: str | None = None,
        document: dict[str, Any] | None = None,
        selection: dict[str, Any] | None = None,
        clear_selection: bool = False,
        editor_ui: dict[str, Any] | None = None,
        file_path: str | None = None,
        create_new: bool = False,
        expected_hash: str | None = None,
        summary: str = "Manual edit in editor",
    ) -> types.CallToolResult:
        try:
            rec = store.sync_from_ui(
                doc_id,
                document=document,
                selection=selection,
                clear_selection=clear_selection,
                editor_ui=editor_ui,
                file_path=file_path,
                create_new=create_new,
                expected_hash=expected_hash,
                summary=summary,
            )
            return _tool_result(
                "Synced UI state.",
                {
                    "ok": True,
                    "docId": rec.doc_id,
                    "baseHash": rec.base_hash,
                    "dirty": rec.dirty,
                    "versions": store.version_summary(rec.doc_id),
                    "documents": store.list_documents(),
                },
            )
        except ApiError as exc:
            return _tool_result(str(exc), {"ok": False, "error": str(exc)}, is_error=True)

    @mcp.tool(
        name="app_rollback_version",
        description="App-only: roll back a document to an earlier immutable version snapshot.",
        meta=APP_ONLY_META,
        structured_output=False,
    )
    def app_rollback_version(version_id: str, doc_id: str | None = None) -> types.CallToolResult:
        try:
            res = store.rollback_version(doc_id, version_id)
            res["versions"] = store.version_summary(res["docId"])
            return _tool_result(f"Rolled back to {version_id}.", res)
        except ApiError as exc:
            return _tool_result(str(exc), {"ok": False, "error": str(exc)}, is_error=True)

    @mcp.tool(
        name="app_list_files",
        description="App-only: list sequence files inside trusted roots for the in-app file picker.",
        meta=APP_ONLY_META,
        structured_output=False,
    )
    def app_list_files(directory: str | None = None) -> types.CallToolResult:
        try:
            return _tool_result("Listed files.", {"ok": True, **store.list_files(directory)})
        except ApiError as exc:
            return _tool_result(str(exc), {"ok": False, "error": str(exc)}, is_error=True)

    @mcp.tool(
        name="app_open_file",
        description="App-only: open a local GenBank, FASTA or SnapGene (.dna) file from trusted roots into the editor.",
        meta=APP_ONLY_META,
        structured_output=False,
    )
    def app_open_file(path: str) -> types.CallToolResult:
        try:
            rec = store.open_file(path)
            return _tool_result(
                f"Opened {rec.document['name']}.",
                {
                    "ok": True,
                    "docId": rec.doc_id,
                    "document": rec.document,
                    "baseHash": rec.base_hash,
                    "filePath": rec.file_path,
                    "dirty": rec.dirty,
                    "versions": store.version_summary(rec.doc_id),
                    "documents": store.list_documents(),
                },
            )
        except ApiError as exc:
            return _tool_result(str(exc), {"ok": False, "error": str(exc)}, is_error=True)

    @mcp.tool(
        name="app_save_file",
        description="App-only: save/export the current document atomically inside trusted roots.",
        meta=APP_ONLY_META,
        structured_output=False,
    )
    def app_save_file(
        doc_id: str | None = None,
        path: str | None = None,
        fmt: str | None = None,
        allow_lossy: bool = False,
        overwrite: bool = False,
        expected_hash: str | None = None,
    ) -> types.CallToolResult:
        _trace("tool.app_save_file", f"path={path!r} fmt={fmt!r}")
        try:
            res = store.save_document_to_file(
                doc_id, path=path, fmt=fmt, allow_lossy=allow_lossy, overwrite=overwrite,
                expected_hash=expected_hash,
            )
            return _tool_result(f"Saved {res['path']}.", res)
        except ApiError as exc:
            return _tool_result(str(exc), {"ok": False, "error": str(exc)}, is_error=True)

    @mcp.tool(
        name="app_language",
        description="App-only: read the system language and choose a display language for the editor.",
        meta=APP_ONLY_META,
        structured_output=False,
    )
    def app_language(preference: Literal["system", "zh", "en"] | None = None) -> types.CallToolResult:
        try:
            return _tool_result("Editor language.", language_settings(preference))
        except ApiError as exc:
            return _tool_result(str(exc), {"ok": False, "error": str(exc)}, is_error=True)

    poll_logged = {"done": False}

    @mcp.tool(
        name="app_poll_updates",
        description="App-only: check for newly opened documents, pending patches, or editor view commands since `since_revision`.",
        meta=APP_ONLY_META,
        structured_output=False,
    )
    def app_poll_updates(since_revision: int = 0) -> types.CallToolResult:
        res = store.poll_ui_updates(since_revision=since_revision)
        if not poll_logged["done"] or res.get("changed"):
            poll_logged["done"] = True
            _trace("tool.app_poll_updates", f"since={since_revision} rev={res.get('revision')} changed={res.get('changed')}")
        return _tool_result("Polled updates.", {"ok": True, **res})

    @mcp.tool(
        name="app_primer_tm",
        description="App-only: calculate SantaLucia 1998 Tm for a primer binding core inside the editor UI.",
        meta=APP_ONLY_META,
        structured_output=False,
    )
    def app_primer_tm(binding_sequence: str) -> types.CallToolResult:
        try:
            res = primer_annotation_tm({"bindingSequence": binding_sequence})
            return _tool_result(f"Tm = {res['tmC']} °C", {"ok": True, **res})
        except ApiError as exc:
            return _tool_result(str(exc), {"ok": False, "error": str(exc)}, is_error=True)

    return mcp, store
