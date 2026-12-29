/**
 * SEP-1865 MCP Apps bridge for GeneCode (`@modelcontextprotocol/ext-apps`).
 *
 * Connects the GeneCode OVE editor directly to any MCP Apps host (Antigravity side
 * pane / global view, Claude Desktop / Claude.ai, ChatGPT, Goose, or BioSeeki) over
 * JSON-RPC postMessage — with zero local HTTP ports, zero CORS issues, and
 * protocol-enforced human confirmation (all mutation tools are `visibility: ["app"]`).
 */
import { connectLanguage, setHostLocale } from "../i18n/language";
import { version } from "../../package.json";
import { tr, localizedError } from "../i18n/messages";
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import type { SequenceDocument, SequenceSelection } from "../types";
import { applyExternalHostPalette, type HostPalette } from "./embeddedHost";
import { isMcpAppRuntime, setMcpTrustedRoots } from "./runtime";
import {
  dispatchLocalAgentPatch,
  setPatchOutcomeInterceptor,
  type PatchOutcomePayload,
} from "./agentPatchInbox";
import { dispatchLocalAgentCommand } from "./agentCommandInbox";
import { getFeatureSegments } from "../editor/featureSegments";
import { fingerprintDocument } from "../agent/fingerprint";
import { codexQuote, codexUpdateId, isCodexPanel } from "./codexReference";
import { isWorkBuddyHost, workBuddyQuote, type PinnedReference } from "./workBuddyReference";

export type McpAppState = {
  connected: boolean;
  connecting: boolean;
  error: string | null;
  docId: string | null;
  canUpdateModelContext: boolean;
  canSendMessage: boolean;
  companion?: boolean;
  workBuddy?: boolean;
  codex?: boolean;
  paired?: boolean;
  reference?: PinnedReference | null;
  lastSyncedHash: string | null;
  trustedRoots: string[];
};

type StructuredPayload = Record<string, unknown>;

type DocumentLoader = (payload: {
  docId: string;
  existingTabId?: string | null;
  document: SequenceDocument;
  filePath?: string | null;
  dirty?: boolean;
}) => string;

type CurrentDocumentGetter = () => {
  tabId: string | null;
  doc: SequenceDocument | null;
  selection: SequenceSelection | null;
  filePath: string | null;
};

type TabDocRecord = {
  docId: string;
  lastSyncedHash: string;
  lastSyncedCoreSignature: string;
};

let appInstance: App | null = null;
let connectPromise: Promise<App | null> | null = null;
let docLoader: DocumentLoader | null = null;
let currentDocGetter: CurrentDocumentGetter | null = null;
let lastUiRevision = 0;
let pollInFlight = false;
let pollTimer: number | null = null;
let syncTimer: number | null = null;
let resolvePending: ((ok: boolean) => void) | null = null;
function cancelPendingSync(): void {
  if (syncTimer !== null) window.clearTimeout(syncTimer);
  syncTimer = null;
  resolvePending?.(false);
  resolvePending = null;
}
let syncChain: Promise<unknown> = Promise.resolve();
const tabToDoc = new Map<string, TabDocRecord>();
const docToTab = new Map<string, string>();
const handledRequestIds = new Set<string>();
const stateListeners = new Set<() => void>();

function bindTabDoc(tabId: string, record: TabDocRecord): void {
  const prev = tabToDoc.get(tabId);
  if (prev && prev.docId !== record.docId && docToTab.get(prev.docId) === tabId) {
    docToTab.delete(prev.docId);
  }
  const prevTab = docToTab.get(record.docId);
  if (prevTab && prevTab !== tabId) {
    tabToDoc.delete(prevTab);
  }
  tabToDoc.set(tabId, record);
  docToTab.set(record.docId, tabId);
}

export function getDocIdForTab(tabId: string | null | undefined): string | null {
  if (!tabId) return null;
  return tabToDoc.get(tabId)?.docId ?? null;
}

export function getTabIdForDoc(docId: string | null | undefined): string | null {
  if (!docId) return null;
  return docToTab.get(docId) ?? null;
}

export function notifyMcpTabClosed(tabId: string): void {
  const prev = tabToDoc.get(tabId);
  if (prev) {
    tabToDoc.delete(tabId);
    if (docToTab.get(prev.docId) === tabId) {
      docToTab.delete(prev.docId);
    }
  }
}

function activeTabRecord(): TabDocRecord | null {
  const tabId = currentDocGetter?.().tabId ?? null;
  if (tabId && tabToDoc.has(tabId)) return tabToDoc.get(tabId)!;
  return null;
}

function enqueueSync<T>(work: () => Promise<T>): Promise<T> {
  const next = syncChain.then(work, work);
  syncChain = next.catch(() => undefined);
  return next;
}

let bridgeState: McpAppState = {
  connected: false,
  connecting: false,
  error: null,
  docId: null,
  canUpdateModelContext: false,
  canSendMessage: false,
  lastSyncedHash: null,
  trustedRoots: [],
};

function setState(patch: Partial<McpAppState>): void {
  bridgeState = { ...bridgeState, ...patch };
  for (const listener of stateListeners) listener();
}

export function getMcpAppState(): McpAppState {
  return bridgeState;
}

export function subscribeMcpAppState(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => { stateListeners.delete(listener); };
}

function readStructured(result: unknown): StructuredPayload | null {
  if (!result || typeof result !== "object") return null;
  const r = result as { structuredContent?: unknown; structured_content?: unknown };
  const sc = r.structuredContent ?? r.structured_content;
  if (sc && typeof sc === "object" && !Array.isArray(sc)) {
    return sc as StructuredPayload;
  }
  return null;
}

function applyHostContext(ctx: ReturnType<App["getHostContext"]>): void {
  if (!ctx) return;
  setHostLocale(ctx.locale);
  const theme = ctx.theme === "dark" ? "dark" : "light";
  try {
    if (ctx.theme) applyDocumentTheme(ctx.theme);
    if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  } catch {
    // Non-fatal style helper failure
  }
  const vars = (ctx.styles?.variables ?? {}) as Record<string, string | undefined>;
  const dark = theme === "dark";
  const palette: HostPalette = {
    mode: theme,
    colors: {
      bg: vars["--color-background-primary"] || (dark ? "#13161b" : "#faf9f5"),
      surface: vars["--color-background-primary"] || (dark ? "#181c23" : "#faf9f5"),
      raised: vars["--color-background-secondary"] || (dark ? "#1e232c" : "#f3f1ea"),
      subtle: vars["--color-background-secondary"] || (dark ? "#1b2028" : "#f0eee6"),
      border: vars["--color-border-primary"] || (dark ? "#2d3542" : "#e2dfd7"),
      divider: vars["--color-border-secondary"] || (dark ? "#252c38" : "#eae7df"),
      ink: vars["--color-text-primary"] || (dark ? "#edf1f7" : "#1c1f24"),
      secondary: vars["--color-text-secondary"] || (dark ? "#aeb8c7" : "#555a63"),
      muted: vars["--color-text-tertiary"] || (dark ? "#7d899b" : "#777c85"),
      accent: vars["--color-ring-info"] || vars["--color-text-info"] || (dark ? "#60a5fa" : "#2563eb"),
      selection: vars["--color-background-info"] || (dark ? "rgba(96,165,250,0.22)" : "rgba(37,99,235,0.14)"),
    },
  };
  applyExternalHostPalette(palette, vars["--font-sans"]);
}

export async function callMcpServerTool(
  name: string,
  args: Record<string, unknown> = {},
): Promise<StructuredPayload> {
  const app = appInstance ?? (await ensureMcpAppConnected());
  if (!app) throw new Error("GeneCode MCP App host is not connected.");
  const raw = await app.callServerTool({ name, arguments: args });
  const structured = readStructured(raw);
  if (!structured) {
    throw new Error(`Server tool '${name}' returned no structured payload.`);
  }
  if (structured.ok === false) {
    throw new Error(localizedError(String(structured.error || `Server tool '${name}' failed.`)));
  }
  return structured;
}

function normalizeIncomingDocument(raw: unknown): SequenceDocument | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.sequence !== "string") return null;
  const features = Array.isArray(obj.features)
    ? obj.features
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
        .map((f, idx) => ({
          id: typeof f.id === "string" && f.id ? f.id : `feat-${idx + 1}`,
          name: typeof f.name === "string" && f.name ? f.name : String(f.type || `feature_${idx + 1}`),
          type: typeof f.type === "string" && f.type ? f.type : "misc_feature",
          start: Number(f.start ?? 0),
          end: Number(f.end ?? 0),
          strand: (f.strand === -1 || f.strand === "-" || f.strand === "-1" ? -1 : 1) as 1 | -1,
          qualifiers: (f.qualifiers && typeof f.qualifiers === "object"
            ? f.qualifiers
            : {}) as Record<string, string[]>,
          ...(typeof f.color === "string" ? { color: f.color } : {}),
          ...(Array.isArray(f.segments) ? { segments: f.segments as { start: number; end: number }[] } : {}),
        }))
    : [];
  return {
    name: typeof obj.name === "string" && obj.name ? obj.name : "Untitled",
    sequence: obj.sequence,
    circular: Boolean(obj.circular),
    accession: typeof obj.accession === "string" ? obj.accession : undefined,
    version: typeof obj.version === "string" ? obj.version : undefined,
    features,
  };
}

function coreDocSignature(doc: SequenceDocument): string {
  const feats = JSON.stringify(doc.features.map(f => [
    f.id, f.name, f.type, f.start, f.end, f.strand, f.segments,
    Object.entries(f.qualifiers ?? {}).sort(([a], [b]) => a.localeCompare(b)),
  ]));
  return `${doc.name}|${doc.circular ? 1 : 0}|${doc.sequence.toUpperCase()}|${feats}`;
}

async function ensureDocumentLoaded(payload: StructuredPayload): Promise<void> {
  if ("reference" in payload) setState({ reference: payload.reference as McpAppState["reference"] });
  if ("shared" in payload) setState({ paired: Boolean(payload.shared) });
  const docId = typeof payload.docId === "string" ? payload.docId : bridgeState.docId;
  if (Array.isArray(payload.trustedRoots)) {
    const roots = payload.trustedRoots.filter((r): r is string => typeof r === "string");
    setMcpTrustedRoots(roots);
    setState({ trustedRoots: roots });
  }
  const doc = normalizeIncomingDocument(payload.document);
  const filePath = typeof payload.filePath === "string" ? payload.filePath : null;
  const dirty = Boolean(payload.dirty);

  if (!doc && docId) {
    try {
      const full = await callMcpServerTool("app_get_document", { doc_id: docId });
      if (!full.document || full.docId !== docId) return;
      await ensureDocumentLoaded(full);
      if (full.pendingPatch) await deliverPendingPatch(full.pendingPatch, full);
      return;
    } catch {
      return;
    }
  }
  if (!doc || !docId) return;

  const incomingHash = typeof payload.baseHash === "string" ? payload.baseHash : fingerprintDocument(doc);
  const incomingCore = coreDocSignature(doc);
  const existingTabId = docToTab.get(docId) ?? null;
  const snap = currentDocGetter?.();
  const current = snap?.doc ?? null;
  const activeTabId = snap?.tabId ?? null;
  const sameTabAndCore = Boolean(
    existingTabId &&
    activeTabId === existingTabId &&
    current &&
    coreDocSignature(current) === incomingCore,
  );
  let resolvedTabId = existingTabId;
  if (docLoader && !sameTabAndCore) {
    resolvedTabId = docLoader({ docId, existingTabId, document: doc, filePath, dirty });
  }
  if (resolvedTabId) {
    bindTabDoc(resolvedTabId, {
      docId,
      lastSyncedHash: incomingHash,
      lastSyncedCoreSignature: incomingCore,
    });
  }
  setState({ docId, lastSyncedHash: incomingHash });
}

function matchesTarget(docId: unknown, baseHash: unknown): boolean {
  const tab = activeTabRecord();
  const doc = currentDocGetter?.().doc;
  return Boolean(tab && doc && tab.docId === docId && tab.lastSyncedHash === baseHash
    && coreDocSignature(doc) === tab.lastSyncedCoreSignature);
}

async function deliverPendingPatch(pending: unknown, target: StructuredPayload): Promise<void> {
  if (!pending || typeof pending !== "object") return;
  const p = pending as Record<string, unknown>;
  const reqId = typeof p.requestId === "string" ? p.requestId : "";
  if (!reqId || handledRequestIds.has(reqId)) return;
  if (!p.patch || typeof p.patch !== "object") return;
  // Wait briefly for OVE editor mount/state sync before previewing patch
  await new Promise((resolve) => window.setTimeout(resolve, 180));
  // Auto-focus the first patched locus so the user immediately sees the change on map/sequence
  const patchObj = p.patch as Record<string, unknown>;
  if (!matchesTarget(target.docId, patchObj.baseHash) || handledRequestIds.has(reqId)) return;
  const ops = Array.isArray(patchObj.operations) ? patchObj.operations : [];
  const firstOp = ops.find((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"));
  if (firstOp) {
    if (typeof firstOp.start === "number" && typeof firstOp.end === "number" && firstOp.end > firstOp.start) {
      await dispatchLocalAgentCommand(`${reqId}-focus`, "focus", { start: firstOp.start, end: firstOp.end });
    } else if (typeof firstOp.position === "number") {
      const pos = firstOp.position;
      await dispatchLocalAgentCommand(`${reqId}-focus`, "focus", { start: Math.max(0, pos - 3), end: pos + 3 });
    }
  }
  if (!matchesTarget(target.docId, patchObj.baseHash)) return;
  handledRequestIds.add(reqId);
  dispatchLocalAgentPatch({ requestId: reqId, patch: p.patch });
}

async function deliverCommands(target: StructuredPayload): Promise<void> {
  const { requestId, commands, docId, baseHash } = target;
  if (typeof requestId !== "string" || !Array.isArray(commands) || commands.length === 0) return;
  if (handledRequestIds.has(requestId)) return;
  await new Promise((resolve) => window.setTimeout(resolve, 120));
  for (let i = 0; i < commands.length; i += 1) {
    if (!matchesTarget(docId, baseHash)) return;
    const item = commands[i] as Record<string, unknown> | null;
    if (!item || typeof item.command !== "string") return;
    const args = item.args && typeof item.args === "object" ? (item.args as Record<string, unknown>) : {};
    const outcome = await dispatchLocalAgentCommand(`${requestId}-${i}`, item.command, args);
    if (!outcome.ok) return;
  }
  if (!matchesTarget(docId, baseHash)) return;
  if (bridgeState.companion || bridgeState.workBuddy || bridgeState.codex) {
    await callMcpServerTool("app_ack_command", { request_id: requestId, doc_id: docId, base_hash: baseHash });
  }
  handledRequestIds.add(requestId);
}

async function handleToolPayload(payload: StructuredPayload): Promise<void> {
  if (typeof payload.uiRevision === "number" && payload.uiRevision > lastUiRevision) {
    lastUiRevision = payload.uiRevision;
  }
  const action = String(payload.action || "");
  // A host can replay the same tool result as it attaches its right panel.
  // Claim it before awaiting document IO so two callbacks cannot mint two tabs.
  if (action === "open_document" && typeof payload.requestId === "string") {
    if (handledRequestIds.has(payload.requestId)) return;
    handledRequestIds.add(payload.requestId);
  }
  if (action === "open_document" || payload.document || payload.docId) {
    await ensureDocumentLoaded(payload);
  }
  if (action === "propose_patch" && payload.patch) {
    await deliverPendingPatch({ requestId: payload.requestId, patch: payload.patch }, payload);
  } else if (payload.pendingPatch) {
    await deliverPendingPatch(payload.pendingPatch, payload);
  }
  if (action === "editor_commands" && Array.isArray(payload.commands)) {
    await deliverCommands(payload);
  }
}

async function pollServerUpdates(): Promise<void> {
  if (!appInstance || pollInFlight || (typeof document !== "undefined" && document.hidden)) return;
  pollInFlight = true;
  try {
    const before = currentDocGetter?.();
    const res = await callMcpServerTool("app_poll_updates", { since_revision: lastUiRevision });
    const after = currentDocGetter?.();
    if (before?.tabId !== after?.tabId || before?.doc !== after?.doc || res.changed !== true) return;
    // A manual edit may still be waiting in the debounce queue. Never replace it with a poll.
    const tab = activeTabRecord();
    if (tab && after?.doc && coreDocSignature(after.doc) !== tab.lastSyncedCoreSignature) return;
    await ensureDocumentLoaded(res);
    if (res.pendingPatch) {
      await deliverPendingPatch(res.pendingPatch, res);
    }
    if (Array.isArray(res.commands)) {
      for (const batch of res.commands) {
        if (!batch || typeof batch !== "object") continue;
        const b = batch as Record<string, unknown>;
        if (b.docId === res.docId && b.baseHash === res.baseHash) await deliverCommands(b);
      }
    }
    if (typeof res.revision === "number") lastUiRevision = res.revision;
  } catch {
    // Transient poll error; retry on next tick
  } finally {
    pollInFlight = false;
  }
}

async function publishPatchReceiptContext(
  status: "applied" | "rejected",
  detail: string,
  baseHash?: string,
  versionId?: string,
): Promise<void> {
  // A patch notification must never replace an unsent Codex selection.
  if (!appInstance || bridgeState.codex) return;
  const caps = appInstance.getHostCapabilities();
  if (!caps?.updateModelContext) return;
  const doc = currentDocGetter?.().doc;
  const docName = doc?.name || "GeneCode";
  const label = status === "applied"
    ? tr("GeneCode: 已应用修改 ({0}{1})", docName, versionId ? ` ${versionId}` : "")
    : tr("GeneCode: 已取消修改 ({0})", docName);
  const receiptDocId = activeTabRecord()?.docId ?? bridgeState.docId;
  const text = [
    `[GeneCode Patch ${status === "applied" ? "Applied" : "Rejected"}]`,
    `Document: ${docName}${doc ? ` (${doc.sequence.length} bp, ${doc.circular ? "circular" : "linear"})` : ""}`,
    `docId: ${receiptDocId ?? "active"}`,
    ...(baseHash ? [`newBaseHash: ${baseHash}`] : []),
    ...(versionId ? [`versionId: ${versionId}`] : []),
    `Detail: ${detail}`,
  ].join("\n");
  try {
    await appInstance.updateModelContext({
      content: [
        {
          type: "text",
          text,
          _meta: {
            "com.google.antigravity/ui": {
              label,
              description: baseHash ? `baseHash=${baseHash}` : detail,
            },
          },
        } as unknown as { type: "text"; text: string },
      ],
    });
  } catch {
    // Host context attachment is best-effort
  }
}

export async function commitMcpPreview(requestId: string, document: SequenceDocument): Promise<void> {
  cancelPendingSync();
  await enqueueSync(() => handlePatchOutcomeForMcp({ requestId, status: "applied", document }));
}

async function handlePatchOutcomeForMcp(outcome: PatchOutcomePayload): Promise<void> {
  if (!appInstance || !outcome.requestId || outcome.requestId === "unknown") {
    if (outcome.status === "applied") throw new Error(tr("未连接 GeneCode，无法提交当前预览"));
    return;
  }
  if (outcome.status === "applied") {
    const appliedDoc = outcome.document ?? currentDocGetter?.().doc ?? null;
    try {
      const res = await callMcpServerTool("app_apply_patch", {
        request_id: outcome.requestId,
        ...(appliedDoc ? { resulting_document: appliedDoc } : {}),
      });
      if (typeof res.baseHash === "string") {
        const appliedDocId = typeof res.docId === "string" ? res.docId : (activeTabRecord()?.docId ?? bridgeState.docId);
        const appliedTabId = (appliedDocId ? docToTab.get(appliedDocId) : null) ?? currentDocGetter?.().tabId ?? null;
        if (appliedTabId && appliedDocId && appliedDoc && typeof appliedDoc === "object" && "sequence" in appliedDoc) {
          bindTabDoc(appliedTabId, {
            docId: appliedDocId,
            lastSyncedHash: res.baseHash,
            lastSyncedCoreSignature: coreDocSignature(appliedDoc as SequenceDocument),
          });
        }
        setState({
          ...(appliedDocId ? { docId: appliedDocId } : {}),
          lastSyncedHash: res.baseHash,
        });
        void publishPatchReceiptContext(
          "applied",
          outcome.detail || "User confirmed and applied patch.",
          res.baseHash,
          typeof res.versionId === "string" ? res.versionId : undefined,
        );
      }
    } catch (error) {
      throw new Error(tr("服务器未确认本次修改，请重新读取文档。{0}", String(error)));
    }
  } else if (outcome.status === "rejected") {
    try {
      await callMcpServerTool("app_reject_patch", {
        request_id: outcome.requestId,
        reason: outcome.detail || "Declined by user",
      });
      void publishPatchReceiptContext(
        "rejected",
        outcome.detail || "Declined by user",
        bridgeState.lastSyncedHash ?? undefined,
      );
    } catch {
      setState({ error: tr("拒绝回执未送达，请刷新文档确认状态") });
    }
  }
}

async function performTabSync(options: {
  tabId: string | null;
  doc: SequenceDocument | null;
  filePath?: string | null;
  selection?: Record<string, unknown> | null;
  clearSelection?: boolean;
  editorUi?: Record<string, unknown> | null;
  forceActivate?: boolean;
  summary?: string;
}): Promise<boolean> {
  if (!isMcpAppRuntime() || !appInstance) return false;
  const { tabId, doc: liveDoc, filePath, selection = null, clearSelection = false, editorUi = null, forceActivate = false, summary } = options;
  if (!tabId) return false;

  const existing = tabToDoc.get(tabId);

  // Empty new tab before the user loads/pastes any sequence: do not overwrite other docs
  if (!existing && (!liveDoc || !liveDoc.sequence)) {
    setState({ docId: null, lastSyncedHash: null });
    return true;
  }

  // Brand-new non-empty tab (pasted, uploaded, cloned, derived, or demo): mint its own independent docId!
  if (!existing && liveDoc && liveDoc.sequence) {
    const res = await callMcpServerTool("app_sync_document", {
      create_new: true,
      document: liveDoc,
      ...(filePath ? { file_path: filePath } : {}),
      ...(selection !== null ? { selection } : {}),
      ...(clearSelection ? { clear_selection: true } : {}),
      ...(editorUi !== null ? { editor_ui: editorUi } : {}),
      summary: summary || `Opened ${liveDoc.name || "construct"} in editor tab`,
    });
    if (typeof res.docId === "string") {
      const nextHash = typeof res.baseHash === "string" ? res.baseHash : fingerprintDocument(liveDoc);
      bindTabDoc(tabId, {
        docId: res.docId,
        lastSyncedHash: nextHash,
        lastSyncedCoreSignature: coreDocSignature(liveDoc),
      });
      setState({ docId: res.docId, lastSyncedHash: nextHash });
    }
    return true;
  }

  if (!existing) return false;

  const currentHash = liveDoc ? fingerprintDocument(liveDoc) : null;
  const shouldSendDoc = Boolean(
    liveDoc &&
    liveDoc.sequence &&
    currentHash &&
    currentHash !== existing.lastSyncedHash &&
    coreDocSignature(liveDoc) !== existing.lastSyncedCoreSignature,
  );
  const switchingActive = bridgeState.docId !== existing.docId;

  if (!forceActivate && !switchingActive && !shouldSendDoc && selection === null && !clearSelection && editorUi === null) {
    return true;
  }

  const res = await callMcpServerTool("app_sync_document", {
    doc_id: existing.docId,
    expected_hash: existing.lastSyncedHash,
    ...(shouldSendDoc && liveDoc ? { document: liveDoc } : {}),
    ...(selection !== null ? { selection } : {}),
    ...(clearSelection ? { clear_selection: true } : {}),
    ...(editorUi !== null ? { editor_ui: editorUi } : {}),
    ...(summary ? { summary } : {}),
  });
  const nextDocId = typeof res.docId === "string" ? res.docId : existing.docId;
  const nextHash = typeof res.baseHash === "string" ? res.baseHash : existing.lastSyncedHash;
  bindTabDoc(tabId, {
    docId: nextDocId,
    lastSyncedHash: nextHash,
    lastSyncedCoreSignature: shouldSendDoc && liveDoc ? coreDocSignature(liveDoc) : existing.lastSyncedCoreSignature,
  });
  setState({ docId: nextDocId, lastSyncedHash: nextHash });
  return true;
}

/** Immediately sync active tab switch or newly created tab to its independent server docId. */
export function notifyMcpTabActivated(
  tabId: string,
  doc: SequenceDocument | null,
  filePath?: string | null,
): Promise<boolean> {
  if (!isMcpAppRuntime() || !appInstance) return Promise.resolve(false);
  cancelPendingSync();
  const existing = tabToDoc.get(tabId);
  if (existing) {
    setState({ docId: existing.docId, lastSyncedHash: existing.lastSyncedHash });
  } else {
    setState({ docId: null, lastSyncedHash: null });
  }
  return enqueueSync(() =>
    performTabSync({
      tabId,
      doc,
      filePath: filePath ?? null,
      clearSelection: true,
      forceActivate: true,
    }).catch(() => false),
  );
}

/** Eagerly sync manual UI edits and selection back to the active tab's own server docId. */
export function syncMcpEditorState(
  report: Record<string, unknown>,
  doc?: SequenceDocument | null,
): Promise<boolean> {
  if (!isMcpAppRuntime() || !appInstance) return Promise.resolve(false);
  const originTab = currentDocGetter?.().tabId;
  cancelPendingSync();
  return new Promise((resolve) => {
    resolvePending = resolve;
    syncTimer = window.setTimeout(() => {
      syncTimer = null;
      resolvePending = null;
      void enqueueSync(async () => {
        try {
          const snap = currentDocGetter?.();
          const tabId = snap?.tabId ?? null;
          if (originTab !== tabId || (doc && snap?.doc && coreDocSignature(doc) !== coreDocSignature(snap.doc))) return resolve(false);
          const liveDoc = doc ?? snap?.doc ?? null;
          const selection = (report.currentSelection as Record<string, unknown> | undefined) ?? null;
          const editorUi = (report.editorUi as Record<string, unknown> | undefined) ?? null;
          const ok = await performTabSync({
            tabId,
            doc: liveDoc,
            filePath: snap?.filePath ?? null,
            selection,
            clearSelection: selection === null,
            editorUi,
          });
          resolve(ok);
        } catch {
          resolve(false);
        }
      });
    }, 180);
  });
}

export type QuickAskPreset = "explain" | "pcr" | "mutagenesis" | "sgrna";

function buildSelectionContext(): {
  ok: true;
  doc: SequenceDocument;
  baseHash: string;
  hasSel: boolean;
  rangeLabel: string;
  label: string;
  overlappingNames: string[];
  text: string;
} | { ok: false; detail: string } {
  const snapshot = currentDocGetter?.();
  const doc = snapshot?.doc;
  if (!doc || !doc.sequence) {
    return { ok: false, detail: tr("当前没有已加载的序列。") };
  }
  const activeRec = activeTabRecord();
  const resolvedDocId = activeRec?.docId ?? bridgeState.docId;
  const baseHash = activeRec?.lastSyncedHash || bridgeState.lastSyncedHash || fingerprintDocument(doc);
  const sel = snapshot?.selection;
  const hasSel = Boolean(sel && Number.isFinite(sel.start) && Number.isFinite(sel.end) && sel.start !== sel.end);
  let excerpt = "";
  let gcLine = "";
  let rangeLabel = `full (${doc.sequence.length} bp)`;
  let selIntervals: Array<[number, number]> = [[0, doc.sequence.length]];

  if (hasSel && sel) {
    const start = Math.trunc(sel.start);
    const end = Math.trunc(sel.end);
    const wraps = Boolean(sel.wrapsOrigin) || (start > end && doc.circular);
    const seqSlice = wraps
      ? doc.sequence.slice(start) + doc.sequence.slice(0, end)
      : doc.sequence.slice(Math.min(start, end), Math.max(start, end));
    selIntervals = wraps
      ? [[start, doc.sequence.length], [0, end]]
      : [[Math.min(start, end), Math.max(start, end)]];
    rangeLabel = wraps
      ? `[${start}..${end}) wraps origin (${seqSlice.length} bp)`
      : `[${Math.min(start, end)}..${Math.max(start, end)}) (${seqSlice.length} bp)`;
    const gcCount = (seqSlice.match(/[GC]/gi) ?? []).length;
    gcLine = `GC: ${seqSlice.length ? ((gcCount / seqSlice.length) * 100).toFixed(1) : "0.0"}%`;
    excerpt = seqSlice.length > 300 ? `${seqSlice.slice(0, 150)}...${seqSlice.slice(-150)}` : seqSlice;
  }

  const overlapping = (doc.features ?? []).filter((f) =>
    getFeatureSegments(f, doc.sequence.length).some(part =>
      selIntervals.some(([lo, hi]) => Math.max(lo, part.start) < Math.min(hi, part.end))),
  );
  const overlappingNames = overlapping.slice(0, 6).map((f) => `${f.name} (${f.type}, ${f.start}..${f.end}, ${f.strand === -1 ? "-" : "+"})`);
  const firstFeatureName = hasSel && overlapping.length === 1 ? ` · ${overlapping[0]!.name}` : "";
  const label = hasSel ? `GeneCode: ${doc.name} ${rangeLabel}${firstFeatureName}` : `GeneCode: ${doc.name} (${doc.sequence.length} bp)`;

  const text = [
    `[GeneCode Selection Context]`,
    `Document: ${doc.name} (${doc.sequence.length} bp, ${doc.circular ? "circular" : "linear"})`,
    `docId: ${resolvedDocId ?? "active"}`,
    `baseHash: ${baseHash}`,
    `Coordinate system: zero_based_half_open [start, end)`,
    `Range: ${rangeLabel}`,
    ...(gcLine ? [gcLine] : []),
    ...(overlappingNames.length ? [`Features: ${overlappingNames.join("; ")}`] : []),
    ...(excerpt ? [`Sequence (5'->3'): ${excerpt}`] : []),
  ].join("\n");

  return { ok: true, doc, baseHash, hasSel, rangeLabel, label, overlappingNames, text };
}

let codexDraft: { referenceId: string; updateId: string } | null = null;

export async function clearMcpReference(): Promise<void> {
  const referenceId = bridgeState.reference?.referenceId;
  if (!referenceId) return;
  await enqueueSync(async () => {
    await callMcpServerTool("app_clear_reference", { reference_id: referenceId });
    if (bridgeState.reference?.referenceId === referenceId) setState({ reference: null });
    if (bridgeState.codex && appInstance && codexDraft?.referenceId === referenceId) {
      const previous = codexDraft;
      codexDraft = null;
      if (codexUpdateId(appInstance.getHostContext()) === previous.updateId) {
        await appInstance.updateModelContext({ content: [] });
      }
    }
  });
}

async function quotePinnedSelection(): Promise<{ ok: boolean; detail: string }> {
  const snap = currentDocGetter?.();
  if (!snap?.tabId || !snap.doc?.sequence) return { ok: false, detail: tr("请先打开序列") };
  const hash = fingerprintDocument(snap.doc);
  const sameTab = () => {
    const now = currentDocGetter?.();
    return now?.tabId === snap.tabId && now.doc && fingerprintDocument(now.doc) === hash;
  };
  const sel = snap.selection;
  const selection = sel && sel.start !== sel.end
    ? { start: sel.start, end: sel.end, wrapsOrigin: sel.start > sel.end || Boolean(sel.wrapsOrigin) }
    : null;
  cancelPendingSync();
  return enqueueSync(async () => {
    if (!sameTab()) throw new Error(tr("文档已切换，请重新引用"));
    await performTabSync({ ...snap, selection, clearSelection: !selection, forceActivate: true });
    const tab = activeTabRecord();
    if (!tab || !sameTab()) throw new Error(tr("文档已更新，请重新引用"));
    const result = await callMcpServerTool("app_pin_selection", {
      doc_id: tab.docId, base_hash: tab.lastSyncedHash, selection,
    });
    const reference = result.reference as McpAppState["reference"];
    if (!reference?.referenceId) throw new Error(tr("未收到引用回执，请重试"));
    setState({ reference, paired: Boolean(result.shared) });
    if (bridgeState.codex) {
      if (!sameTab() || document.hidden) throw new Error(tr("面板或文档已切换，请重新引用"));
      if (appInstance?.getHostCapabilities()?.updateModelContext) {
        try {
          const response = await appInstance.updateModelContext(codexQuote(reference));
          const updateId = codexUpdateId(response._meta);
          if (updateId) {
            codexDraft = { referenceId: reference.referenceId, updateId };
            return { ok: true, detail: tr("Codex 已接收 {0} bp 选区引用", reference.length) };
          }
        } catch { /* The host may have switched threads or detached the composer. */ }
      }
      return { ok: false, detail: tr("选区已固定，Codex 未确认添加。请检查左侧输入框，或要求读取 GeneCode 最新引用。") };
    }
    if (bridgeState.workBuddy && appInstance?.getHostCapabilities()?.updateModelContext) {
      if (!sameTab()) throw new Error(tr("文档已切换，请重新引用"));
      try {
        await appInstance.updateModelContext(workBuddyQuote(reference));
        return { ok: true, detail: tr("已将 {0} bp 引用加入 WorkBuddy 草稿", reference.length) };
      } catch {
        return { ok: false, detail: tr("已固定选区，WorkBuddy 未确认接收。可在对话中要求读取 GeneCode 最新引用。") };
      }
    }
    if (result.inDraft) return { ok: true, detail: tr("已将 {0} bp 引用加入 DeepSeek 草稿", reference.length) };
    return { ok: true, detail: tr("已固定 {0} bp · 在{1} 中问「解读 GeneCode 引用选区」", reference.length, result.shared ? tr("配对的客户端") : tr("当前 Agent")) };
  });
}

/** Attach the current user selection/document summary to the user's next prompt (explicit user action only). */
export async function sendSelectionToModelContext(): Promise<{ ok: boolean; detail: string }> {
  if (!appInstance) return { ok: false, detail: tr("MCP 宿主未连接。") };
  if (bridgeState.companion || bridgeState.workBuddy || bridgeState.codex) return quotePinnedSelection();
  const caps = appInstance.getHostCapabilities();
  if (!caps?.updateModelContext) {
    return { ok: false, detail: tr("当前宿主暂不支持附加上下文。") };
  }
  const built = buildSelectionContext();
  if (!built.ok) return built;

  await appInstance.updateModelContext({
    content: [
      {
        type: "text",
        text: built.text,
        _meta: {
          "com.google.antigravity/ui": {
            label: built.label,
            description: `baseHash=${built.baseHash}`,
          },
        },
      } as unknown as { type: "text"; text: string },
    ],
  });
  return { ok: true, detail: tr("已附加 {0} 到下一条对话", built.label) };
}

/** Send an explicit one-click molecular design request directly to the owning conversation. */
export async function askAgentAboutSelection(preset: QuickAskPreset): Promise<{ ok: boolean; detail: string }> {
  if (!appInstance) return { ok: false, detail: tr("MCP 宿主未连接。") };
  const caps = appInstance.getHostCapabilities();
  if (!caps?.message) {
    return { ok: false, detail: tr("当前宿主不支持从侧栏直接发消息，请改用「引用选区」。") };
  }
  const built = buildSelectionContext();
  if (!built.ok) return built;

  const targetPhrase = built.hasSel
    ? tr("「{0}」的当前选区 {1}", built.doc.name, built.rangeLabel)
    : `「${built.doc.name}」（${built.doc.sequence.length} bp）`;

  const prompts: Record<QuickAskPreset, string> = {
    explain: tr("请帮我分析 GeneCode 中 {0} 的关键序列特征、阅读框/调控元件和常见克隆位点，如有需要可以直接用 genecode_view 高亮重点区间。\n\n{1}", targetPhrase, built.text),
    pcr: tr("请用 GeneCode 确定性设计引擎为 {0} 设计 PCR 扩增引物（核验 Tm 和产物长度），并用 genecode_view 的 add_primer 把推荐引物直接标注在当前序列图谱上。\n\n{1}", targetPhrase, built.text),
    mutagenesis: tr("请基于 GeneCode 中 {0} 提出定点突变或酶切位点改造建议，确认坐标后用 genecode_propose_patch 推送补丁到 GeneCode 侧栏供我预览确认。\n\n{1}", targetPhrase, built.text),
    sgrna: tr("请用 GeneCode 确定性设计引擎在 {0} 内设计高分 CRISPR sgRNA 靶点并检查脱靶，并用 genecode_view 高亮排名第一的靶点位置。\n\n{1}", targetPhrase, built.text),
  };

  await appInstance.sendMessage({
    role: "user",
    content: [{ type: "text", text: prompts[preset] }],
  });
  return { ok: true, detail: tr("已发送到左侧对话") };
}

/** App-only helpers for file open/save and primer Tm via MCP server tools. */
export async function mcpListFiles(directory?: string): Promise<{
  directory: string;
  trustedRoots: string[];
  entries: Array<{ name: string; path: string; isDir: boolean; size?: number; ext?: string }>;
}> {
  const res = await callMcpServerTool("app_list_files", directory ? { directory } : {});
  return {
    directory: String(res.directory || ""),
    trustedRoots: Array.isArray(res.trustedRoots) ? res.trustedRoots.map(String) : [],
    entries: Array.isArray(res.entries) ? (res.entries as Array<{ name: string; path: string; isDir: boolean; size?: number; ext?: string }>) : [],
  };
}

export async function mcpOpenFile(filePath: string): Promise<void> {
  const res = await callMcpServerTool("app_open_file", { path: filePath });
  await ensureDocumentLoaded(res);
}

export async function mcpSaveCurrentDocument(options?: {
  path?: string;
  fmt?: "genbank" | "fasta";
  allowLossy?: boolean;
  overwrite?: boolean;
}): Promise<{ path: string; format: string; bytes: number }> {
  const snap = currentDocGetter?.();
  if (!snap?.doc?.sequence || !snap.tabId) throw new Error(tr("当前标签没有可保存的文档"));
  const { tabId, doc, filePath } = snap;
  const signature = coreDocSignature(doc);
  const stillCurrent = () => {
    const live = currentDocGetter?.();
    return live?.tabId === tabId && live.doc && coreDocSignature(live.doc) === signature;
  };
  const target = await enqueueSync(async () => {
    if (!stillCurrent()) throw new Error(tr("文档已切换，请确认后再保存"));
    const synced = await performTabSync({ tabId, doc, filePath, forceActivate: true, summary: "Pre-save sync" });
    const record = tabToDoc.get(tabId);
    if (!synced || !stillCurrent() || !record || record.lastSyncedCoreSignature !== signature) {
      throw new Error(tr("文档已更新，请核对版本后再保存"));
    }
    return record;
  });
  const res = await callMcpServerTool("app_save_file", {
    doc_id: target.docId,
    expected_hash: target.lastSyncedHash,
    ...(options?.path ? { path: options.path } : {}),
    ...(options?.fmt ? { fmt: options.fmt } : {}),
    allow_lossy: Boolean(options?.allowLossy),
    overwrite: Boolean(options?.overwrite),
  });
  if (!stillCurrent()) throw new Error(tr("已保存此前的版本，当前文档仍有未保存的更改"));
  return {
    path: String(res.path || ""),
    format: String(res.format || "genbank"),
    bytes: Number(res.bytes || 0),
  };
}

export async function mcpPrimerTm(bindingSequence: string): Promise<{
  tmC: number;
  method: string;
  conditions: Record<string, number>;
}> {
  const res = await callMcpServerTool("app_primer_tm", { binding_sequence: bindingSequence });
  return {
    tmC: Number(res.tmC),
    method: String(res.method || "santalucia-1998-primer3"),
    conditions: (res.conditions ?? {}) as Record<string, number>,
  };
}

export function registerMcpAppCallbacks(callbacks: {
  loadDocument: DocumentLoader;
  getCurrent: CurrentDocumentGetter;
}): () => void {
  docLoader = callbacks.loadDocument;
  currentDocGetter = callbacks.getCurrent;
  setPatchOutcomeInterceptor((outcome) => {
    if (outcome.status !== "applied") void handlePatchOutcomeForMcp(outcome);
  });
  return () => {
    docLoader = null;
    currentDocGetter = null;
    setPatchOutcomeInterceptor(null);
  };
}

export function ensureMcpAppConnected(): Promise<App | null> {
  if (!isMcpAppRuntime()) return Promise.resolve(null);
  if (appInstance) return Promise.resolve(appInstance);
  if (connectPromise) return connectPromise;

  setState({ connecting: true, error: null });
  connectPromise = (async () => {
    const app = new App({ name: "GeneCode", version }, {});
    // Register ALL handlers BEFORE connect() so initial tool input/result is never missed.
    app.ontoolinput = () => {
      // Tool execution started; keep current UI responsive
    };
    app.ontoolresult = (result) => {
      const structured = readStructured(result);
      if (structured) {
        void handleToolPayload(structured);
      }
    };
    app.onhostcontextchanged = (ctx) => {
      applyHostContext(ctx);
    };

    try {
      await app.connect();
      appInstance = app;
      applyHostContext(app.getHostContext());
      void connectLanguage(args => callMcpServerTool("app_language", args));
      const caps = app.getHostCapabilities();
      const workBuddy = isWorkBuddyHost(app.getHostVersion()?.name);
      const codex = isCodexPanel();
      setState({
        workBuddy,
        codex,
        connected: true,
        connecting: false,
        companion: app.getHostVersion()?.name === "genecode-companion",
        canUpdateModelContext: codex || workBuddy || app.getHostVersion()?.name === "genecode-companion" || Boolean(caps?.updateModelContext),
        canSendMessage: !codex && !workBuddy && Boolean(caps?.message),
      });
      // Bootstrap with current active document if host didn't send an initial tool result immediately
      window.setTimeout(async () => {
        if (!bridgeState.docId) {
          try {
            const initial = await callMcpServerTool("app_get_document", {});
            await ensureDocumentLoaded(initial);
            if (initial.pendingPatch) await deliverPendingPatch(initial.pendingPatch, initial);
          } catch {
            // Wait for host tool result
          }
        }
      }, 250);
      if (pollTimer === null) {
        pollTimer = window.setInterval(() => {
          void pollServerUpdates();
        }, 800);
      }
      return app;
    } catch (error) {
      connectPromise = null;
      setState({
        connected: false,
        connecting: false,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  })();

  return connectPromise;
}
