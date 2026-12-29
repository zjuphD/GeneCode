/**
 * Report what the editor is showing to the local backend.
 *
 * Why: when GeneCode's editor is embedded (BioSeeki's right sidebar) the external
 * agent has no way to see the user's selection, the open document's features or the
 * restriction sites on screen. Without this the agent has to be told everything in
 * prose, and it cannot check a patch against what the user is actually looking at.
 *
 * The report is the same snapshot shape the deterministic layer already consumes
 * (`currentSequenceDocument` + `currentSelection`, zero-based half-open), and it
 * carries the document fingerprint so a later patch can be refused when the
 * document moved underneath it. Reporting is a **read**: this module never writes a
 * sequence — it only tells the backend what is on screen.
 *
 * The desktop build reports too (its own sidecar serves the same route), so the two
 * runtimes behave identically. Only a static browser preview — no backend at all —
 * skips it.
 */

import { detectRuntime, serverApiToken } from "./runtime";
import { syncMcpEditorState } from "./mcpAppBridge";
import type { SequenceDocument, SequenceSelection } from "../types";
import { EDITOR_CAPABILITIES, normalizeEditorUi, type EditorUiState } from "./editorUiState";

// An external browser has its own workspace. The instance id also changes on reload.
const editorInstanceId = globalThis.crypto?.randomUUID?.();
const embeddedPanelId = typeof window !== "undefined" && window.parent !== window
  ? new URLSearchParams(window.location.search).get("bioseekiPanel") : null;

/** What the editor can tell us right now (the command bridge's `readCurrentState`). */
export type EditorContextSource = {
  document: SequenceDocument;
  selection: SequenceSelection | null;
  sequenceHash?: string;
  editorUi?: EditorUiState | null;
};

export type EditorContextExtras = {
  filePath?: string | null;
  isDirty?: boolean;
  tabId?: string | null;
  /** Enzymes the user has selected for the restriction view, when known. */
  enzymes?: string[];
};

type ReportedFeature = { id?: string; segments?: { start: number; end: number }[]; name: string; type?: string; start: number; end: number; strand?: number | string };

/** Map the canonical document onto the wire shape (capped server-side as well). */
export function buildEditorContextReport(
  source: EditorContextSource,
  extras: EditorContextExtras = {},
): Record<string, unknown> | null {
  const sequence = typeof source.document?.sequence === "string" ? source.document.sequence : "";
  if (sequence === "") return null;

  const features: ReportedFeature[] = [];
  const annotations = source.document.features ?? [];
  for (const feature of annotations.slice(0, 2000)) {
    const start = Number(feature?.start);
    const end = Number(feature?.end);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= sequence.length ||
      end < 0 || end > sequence.length || (start === end && !feature.segments?.length) ||
      (start > end && (!source.document.circular || end === 0))) continue;
    const reported: ReportedFeature = {
      name: String(feature?.name ?? feature?.type ?? "feature"),
      start: Math.trunc(start),
      end: Math.trunc(end),
    };
    if (typeof feature?.id === "string" && feature.id !== "") reported.id = feature.id;
    if (feature?.type) reported.type = String(feature.type);
    if (feature?.strand !== undefined) reported.strand = feature.strand as number | string;
    if (feature.segments?.length) reported.segments = feature.segments.map(({ start, end }) => ({ start, end }));
    features.push(reported);
  }

  const document: Record<string, unknown> = {
    name: source.document.name || "Untitled",
    sequence,
    circular: Boolean(source.document.circular),
  };
  document.featureSummary = features;
  document.featureCount = annotations.length;
  if (extras.filePath) document.path = extras.filePath;
  if (source.sequenceHash) document.sha256 = source.sequenceHash;
  if (typeof extras.isDirty === "boolean") document.dirty = extras.isDirty;

  const report: Record<string, unknown> = { currentSequenceDocument: document };
  if (editorInstanceId && extras.tabId) report.editorIdentity = { panelId: embeddedPanelId, instanceId: editorInstanceId, tabId: extras.tabId };
  const editorUi = normalizeEditorUi(source.editorUi);
  if (editorUi) { report.editorUi = editorUi; report.editorCapabilities = EDITOR_CAPABILITIES; }

  const selection = source.selection;
  if (selection && Number.isFinite(Number(selection.start)) && Number.isFinite(Number(selection.end))) {
    // Two different "start > end" cases, and they must not be conflated
    // (A-EMBED-007 — I got this wrong first time and collapsed a 2680 bp
    // origin-spanning selection into 6 bp):
    //   * `wrapsOrigin: true` — a legitimate selection that runs through position 0;
    //     start > end is correct and the length is (L - start) + end. Pass it through.
    //   * otherwise — a backwards drag (focus before anchor): normalize to a
    //     half-open [min, max), which is what the wire shape means.
    const anchor = Math.trunc(Number(selection.start));
    const focus = Math.trunc(Number(selection.end));
    if (selection.wrapsOrigin) {
      report.currentSelection = { start: anchor, end: focus, wrapsOrigin: true };
    } else if (anchor !== focus) {
      report.currentSelection = { start: Math.min(anchor, focus), end: Math.max(anchor, focus) };
    }
  }
  if (Array.isArray(extras.enzymes) && extras.enzymes.length > 0) report.enzymes = extras.enzymes;
  return report;
}

/**
 * A cheap change signature: report only when something a reader would care about
 * changed. The interval keeps running, but a static editor sends nothing.
 */
export function editorContextSignature(report: Record<string, unknown> | null): string {
  if (report === null) return "empty";
  const document = report.currentSequenceDocument as Record<string, unknown>;
  const selection = report.currentSelection as Record<string, unknown> | undefined;
  return [
    document.sha256 ?? "",
    String(document.name ?? ""),
    String(document.path ?? ""),
    String((document.sequence as string | undefined)?.length ?? 0),
    String((document.featureSummary as unknown[] | undefined)?.length ?? 0),
    document.dirty === true ? "dirty" : "clean",
    selection ? `${selection.start}-${selection.end}${selection.wrapsOrigin ? "w" : ""}` : "none",
    Array.isArray(report.enzymes) ? (report.enzymes as string[]).join(",") : "",
    JSON.stringify(report.editorIdentity ?? null),
    JSON.stringify(normalizeEditorUi(report.editorUi)),
    JSON.stringify(report.editorCapabilities ?? null),
  ].join("|");
}

/**
 * Send one report. Returns false when this runtime has nowhere to report to (a
 * static browser preview) — an expected state, not an error.
 */
let editorContextWrites: Promise<unknown> = Promise.resolve();
export function reportEditorContext(report: Record<string, unknown>): Promise<boolean> {
  // Serialize writes so that a late DNA report cannot undo a newer clear.
  const pending = editorContextWrites.then(() => publishEditorContext(report));
  editorContextWrites = pending.catch(() => undefined);
  return pending;
}

async function publishEditorContext(report: Record<string, unknown>): Promise<boolean> {
  const runtime = await detectRuntime();
  if (runtime === "mcp-app") {
    return syncMcpEditorState(report);
  }
  if (runtime === "browser") return false;
  // A-EMBED-008: when embedded, also hand the report straight to the host frame.
  // The HTTP path is polled (1.5 s report + 2.5 s panel poll + 3 s host refresh in
  // the worst case), which made the sidebar reference lag seconds behind the
  // selection. The message is the fast path; the HTTP report stays the durable one.
  if (typeof window !== "undefined" && window.parent !== window) {
    try {
      window.parent.postMessage({ type: "bioseeki:editor-context", report }, "*");
    } catch {
      // A host that refuses the message just falls back to the polled path.
    }
  }
  const token = serverApiToken();
  const endpoint = "./api/editor/context" + (embeddedPanelId ? "?panelId=" + encodeURIComponent(embeddedPanelId) : "");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === null ? {} : { "X-GeneCode-Token": token }),
    },
    body: JSON.stringify(report),
  });
  // Notify the host only after the authenticated sidecar has accepted the report.
  if (response.ok && typeof window !== "undefined" && window.parent && window.parent !== window) {
    try {
      window.parent.postMessage({ type: "bioseeki:editor-context" }, "*");
    } catch {
      // The host will see the update on its next poll.
    }
  }
  return response.ok;
}
