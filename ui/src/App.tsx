import { LanguagePicker } from "./components/LanguagePicker";
import { subscribeLanguage, languageSnapshot } from "./i18n/language";
import { tr } from "./i18n/messages";
import { useSyncExternalStore, useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { AppBar, Box, Button, Chip, IconButton, Stack, Toolbar, Tooltip } from "@mui/material";
import { ChevronDown, Dna, FileText, PanelLeft, PanelLeftClose, Plus, Scissors, Send, Settings, Sparkles, TestTube2, X } from "lucide-react";
import Sidebar, { type SidebarSection } from "./components/Sidebar";
import Editor from "./components/Editor";
import { SettingsPanel } from "./components/SettingsPanel";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { useWorkspace } from "./workspace/useWorkspace";
import {
  buildEditorContextReport,
  editorContextSignature,
  reportEditorContext,
} from "./platform/editorContextReporter";
import { listenForAgentPatches, notifyPatchOutcome as sendPatchOutcome } from "./platform/agentPatchInbox";
import { PatchChangeList } from "./components/PatchChangeList";
import { usePatchReceiptLedger } from "./platform/patchReceipts";
import { listAgentCommands, listenForAgentCommands, registerAgentCommand } from "./platform/agentCommandInbox";
import { executeTranslationDisplayCommand } from "./platform/editorUiState";
import { executeDocumentCommand } from "./platform/documentCommands";
import { fingerprintDocument } from "./agent/fingerprint";
import { agentCommandDiagnostics } from "./platform/agentCommandInbox";
import type { AgentCommandOutcome, AgentCommandReceipt } from "./platform/agentCommandInbox";
import { useProject } from "./workspace/useProject";
import type { SequenceDocument, SequenceFeature, SequenceSelection } from "./types";
import { fromFeatureSelection } from "./editor/selection";
import { extractSelectionDocument } from "./editor/sequenceActions";
import { saveStateChipLabel } from "./workspace/saveStateLabel";
import { openProjectFile, saveProjectFile } from "./services/projectFiles";
import { parseProjectFile, serializeProjectFile } from "./workspace/projectPersistence";
import type { NewFeatureInput } from "./components/SequenceInspector";
import type { OveApplyContext, OveCommandBridge, OveCommandPreview } from "./editor/oveCommandBridge";
import type { ValidationMarker } from "./agent/validationMarkers";
import { buildPatchDiffMarkers } from "./agent/patchDiffMarkers";

function projectFileDefaultName(name: string): string {
  const safeName = (name.trim() || "GeneCode project")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\.genecode\.json$/i, "");
  return `${safeName}.genecode.json`;
}

import { postToHost, embedded, isMcpApp } from "./platform/embeddedHost";
import { safeGetStorageItem, safeSetStorageItem } from "./platform/safeStorage";
import { listenForSelectionQuotes } from "./platform/selectionQuote";
import {
  askAgentAboutSelection,
  ensureMcpAppConnected,
  getDocIdForTab,
  getMcpAppState,
  notifyMcpTabActivated,
  notifyMcpTabClosed,
  registerMcpAppCallbacks,
  clearMcpReference,
  commitMcpPreview,
  sendSelectionToModelContext,
  subscribeMcpAppState,
  type McpAppState,
  type QuickAskPreset,
} from "./platform/mcpAppBridge";

function App() {
  useSyncExternalStore(subscribeLanguage, languageSnapshot);
  const workspace = useWorkspace();
  const project = useProject();
  const [viewToolbarTarget, setViewToolbarTarget] = useState<HTMLDivElement | null>(null);
  const [mcpState, setMcpState] = useState<McpAppState>(() => getMcpAppState());
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [aiMenuStyle, setAiMenuStyle] = useState<CSSProperties | undefined>(undefined);
  const aiMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const aiMenuPopoverRef = useRef<HTMLDivElement | null>(null);
  const updateActiveProjectState = project.updateActiveState;
  const initializedRef = useRef(false);
  const projectFilePathRef = useRef<string | null>(null);
  const commandBridgeRef = useRef<OveCommandBridge | null>(null);
  // A-EMBED-003: report what the editor shows (document summary, selection,
  // features, fingerprint) to the local backend, so an embedding host such as
  // BioSeeki's right sidebar can see the user's context. The signature check makes
  // it quiet: nothing is sent while the editor sits still.
  const editorContextSignatureRef = useRef<string | null>(null);
  const editorContextExtrasRef = useRef<{ filePath: string | null; isDirty: boolean; tabId?: string | null }>({
    filePath: null,
    isDirty: false,
  });
  useEffect(() => {
    editorContextExtrasRef.current = { filePath: workspace.filePath, isDirty: workspace.isDirty, tabId: project.activeId };
  }, [workspace.filePath, workspace.isDirty, project.activeId]);
  // C11: the bridge's revision must be a *document* version, not OVE's view id
  // (which stays at "initialLoadId" forever). The workspace history length is the
  // canonical version counter: every commit appends one, undo/redo do not — the
  // content-level guard is the fingerprint, which the bridge checks as well.
  const documentRevisionRef = useRef(0);
  documentRevisionRef.current = workspace.history.length;

  const updateWorkspaceSelection = workspace.onSelectionChange;
  useEffect(() => embedded ? listenForSelectionQuotes(() => {
    const bridge = commandBridgeRef.current;
    if (!bridge || !workspace.doc?.sequence || !project.activeId || editorContextExtrasRef.current.tabId !== project.activeId) return null;
    const state = bridge.readCurrentState();
    const report = buildEditorContextReport(state, editorContextExtrasRef.current);
    return report && {report, features:state.document.features, focus:range => {
      bridge.setFocusRange(range);
      updateWorkspaceSelection(bridge.readCurrentState().selection);
    }};
  }) : undefined, [workspace.doc, project.activeId, updateWorkspaceSelection]);
  const emptyEditor = !workspace.doc?.sequence;
  const restoringEditor = workspace.isRestoring || project.isRestoring;
  useEffect(() => {
    if (restoringEditor) return;
    const tick = () => {
      let state: ReturnType<OveCommandBridge["readCurrentState"]> | null = null;
      try {
        state = emptyEditor ? null : commandBridgeRef.current?.readCurrentState() ?? null;
      } catch {
        return; // an editor mid-remount has no readable state; try again next tick
      }
      if (!emptyEditor && state === null) return;
      const report = state === null ? null : buildEditorContextReport(
        {
          document: state.document,
          selection: (state.selection ?? null) as SequenceSelection | null,
          sequenceHash: state.sequenceHash,
          editorUi: state.editorUi,
        },
        editorContextExtrasRef.current,
      );
      const signature = editorContextSignature(report);
      if (signature === editorContextSignatureRef.current) return;
      editorContextSignatureRef.current = signature;
      // Blank tabs have no editor bridge. Publish the empty state explicitly.
      const retry = () => {
        if (editorContextSignatureRef.current === signature) editorContextSignatureRef.current = null;
      };
      void reportEditorContext(report ?? { currentSequenceDocument: null }).then(ok => {
        if (!ok) retry();
        else if (embedded && editorContextSignatureRef.current === signature) postToHost("genecode:context-updated");
      }, retry);
    };
    let frame = 0;
    const afterInteraction = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { frame = 0; tick(); });
    };
    const timer = window.setInterval(tick, 1500);
    if (embedded) {
      window.addEventListener("pointerup", afterInteraction, true);
      window.addEventListener("keyup", afterInteraction, true);
    }
    tick();
    return () => {
      window.clearInterval(timer);
      cancelAnimationFrame(frame);
      window.removeEventListener("pointerup", afterInteraction, true);
      window.removeEventListener("keyup", afterInteraction, true);
    };
  }, [emptyEditor, restoringEditor, project.activeId]);

  const [showSettings, setShowSettings] = useState(false);
  const [sidebarSection, setSidebarSection] = useState<SidebarSection>("annotations");
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window === "undefined") return false;
    return safeGetStorageItem("genecode-sidebar-open-v3") === "true";
  });
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  const [validationMarkers] = useState<ValidationMarker[]>([]);
  // The Proposed diff track is driven by whatever patch is pending review, so
  // the markers are derived from the pending preview instead of pushed in.
  const patchDiffMarkers = useMemo(
    () => (workspace.pendingPreview ? buildPatchDiffMarkers(workspace.pendingPreview) : []),
    [workspace.pendingPreview],
  );

  useEffect(() => {
    safeSetStorageItem("genecode-sidebar-open-v3", String(sidebarOpen));
  }, [sidebarOpen]);

  useEffect(() => {
    const resizeTimer = window.setTimeout(() => {
      window.dispatchEvent(new Event("resize"));
    }, 180);
    return () => window.clearTimeout(resizeTimer);
  }, [sidebarOpen]);

  useEffect(() => {
    const handleShellEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (sidebarOpen && window.innerWidth <= 1100) {
        event.preventDefault();
        setSidebarOpen(false);
        window.setTimeout(() => sidebarToggleRef.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", handleShellEscape);
    return () => window.removeEventListener("keydown", handleShellEscape);
  }, [sidebarOpen]);

  // Initialize after either synchronous localStorage or the asynchronous
  // IndexedDB recovery has produced a document/project. The previous empty
  // dependency list marked the shell initialized on the first null render,
  // leaving a recovered workspace without a project tab after cache loss.
  useEffect(() => {
    if (initializedRef.current) return;
    if (workspace.isRestoring || project.isRestoring) return;
    if (project.projects.length === 0 && !workspace.doc) return;
    initializedRef.current = true;
    if (project.projects.length === 0 && workspace.doc) {
      const created = project.createProject(
        workspace.doc.name || "Untitled",
        workspace.doc,
        workspace.filePath,
        workspace.isDirty,
      );
      workspace.setDoc(created.doc);
      workspace.replaceHistory(created.history);
    } else if (project.projects.length > 0 && project.activeProject) {
      workspace.setDoc(project.activeProject.doc);
      workspace.replaceHistory(project.activeProject.history);
      workspace.setFilePath(project.activeProject.filePath);
      workspace.setIsDirty(project.activeProject.isDirty);
    }
  }, [project.activeProject, project.isRestoring, project.projects.length, workspace.doc, workspace.isRestoring]); // eslint-disable-line react-hooks/exhaustive-deps

  // Canonical commit boundary for a document the editor produced itself (the
  // editor already applied it, so the workspace only records the history entry).
  const commitAgentDocument = workspace.commitAgentDocument;

  const handleAgentCommit = useCallback(
    (nextDoc: SequenceDocument, context: OveApplyContext) =>
      void commitAgentDocument(nextDoc, {
        ...context,
        editorAlreadySynchronized: true,
      }),
    [commitAgentDocument],
  );

  // A-EMBED-005 (P1): a patch proposed by the embedding agent (BioSeeki) is
  // validated and previewed here — never applied on arrival. Approval is a human
  // action in the bar below, so "agent changes are previewed and confirmed before
  // creating a new version" holds for an external agent exactly as it did for the
  // removed built-in one.
  const [agentRequestId, setAgentRequestId] = useState<string | null>(null);
  // GeneCode 2026-10-22 (F3): a preview that ends without apply or cancel is reported back as not applied.
  const receiptLedger = usePatchReceiptLedger({ pendingPreview: workspace.pendingPreview, setStatus: workspace.setStatus, send: sendPatchOutcome });
  const notifyPatchOutcome = receiptLedger.send;
  const livePatchPreviewRef = useRef<{ requestId: string; bridge: OveCommandBridge; preview: OveCommandPreview } | null>(null);
  const applyingPreviewRef = useRef<typeof livePatchPreviewRef.current>(null);
  const loadPatchPreviewRef = useRef(workspace.loadPatchPreview);
  loadPatchPreviewRef.current = workspace.loadPatchPreview;
  useEffect(
    () =>
      listenForAgentPatches(({ requestId, patch }) => {
        receiptLedger.incoming(requestId);
        let validationErrors: readonly string[] = [];
        let accepted = false;
        livePatchPreviewRef.current = null;
        try {
          const bridge = commandBridgeRef.current;
          if (!bridge) throw new Error(tr("编辑器尚未就绪，请等待编辑器加载后重新生成预览"));
          const currentDocument = bridge.readCurrentState().document;
          let effectivePatch = patch;
          if (isMcpApp && typeof patch === "object" && patch !== null) {
            const p = patch as Record<string, unknown>;
            const liveOveHash = fingerprintDocument(currentDocument);
            const serverHash = getMcpAppState().lastSyncedHash;
            // OVE adds deterministic display colors and drops GenBank header fields on roundtrip;
            // if the MCP server already verified baseHash against the canonical document and the live
            // editor DNA matches workspace.doc, adapt baseHash to OVE's roundtrip fingerprint.
            const liveDoc = mcpDocStateRef.current.doc;
            if (
              typeof p.baseHash === "string" &&
              serverHash &&
              p.baseHash === serverHash &&
              p.baseHash !== liveOveHash &&
              liveDoc &&
              currentDocument.sequence.toUpperCase() === liveDoc.sequence.toUpperCase() &&
              currentDocument.features.length === liveDoc.features.length
            ) {
              effectivePatch = { ...p, baseHash: liveOveHash };
            }
          }
          const preview = bridge.previewPatch(effectivePatch as Parameters<OveCommandBridge["previewPatch"]>[0]);
          if (preview.errors.length > 0) validationErrors = preview.errors;
          else {
            accepted = loadPatchPreviewRef.current(effectivePatch, (errors) => { validationErrors = errors; }, currentDocument);
            if (accepted) livePatchPreviewRef.current = { requestId, bridge, preview };
          }
        } catch (error) {
          validationErrors = [error instanceof Error ? error.message : String(error)];
        }
        // C11: only an accepted preview becomes the pending apply request. A rejected
        // one is already answered below; arming it would produce a second receipt.
        setAgentRequestId(accepted ? requestId : null);
        // Remember which document version the pending patch was proposed against.
        armedBaseHashRef.current =
          accepted && mcpDocStateRef.current.doc
            ? fingerprintDocument(mcpDocStateRef.current.doc)
            : null;
        notifyPatchOutcome({
          requestId,
          status: accepted ? "previewed" : "rejected",
          detail: accepted ? tr("预览已生成，等待用户确认") : validationErrors.join("；") || tr("补丁未通过校验"),
          errors: [...validationErrors],
        });
      }),
    [notifyPatchOutcome, receiptLedger],
  );

  // A-EMBED-018：命令通道。把"驱动编辑器"的动作暴露给 agent（切视图、定位、撤销/重做）。
  // 每个 handler 在**调用时**读 commandBridgeRef，所以这里只需注册一次；编辑器重挂载后
  // ref 会指向新实例，命令自动跟过去。
  useEffect(() => {
    const bridgeOf = () => commandBridgeRef.current;
    const ready = () => {
      const bridge = bridgeOf();
      return bridge === null ? { ok: false, error: tr("编辑器尚未就绪（正在重挂载？）") } : null;
    };
    // C11: every command answer carries a receipt — which document (name#hash) and
    // revision the command ran against, plus the selection afterwards. Without it a
    // host cannot tell "the command ran" from "the document it ran on".
    const receipt = (): AgentCommandReceipt | undefined => {
      const bridge = bridgeOf();
      if (bridge === null) return undefined;
      try {
        const state = bridge.readCurrentState();
        const selection = state.selection;
        return {
          documentId: `${state.document.name}#${state.sequenceHash}`,
          revision: state.revision,
          sequenceHash: state.sequenceHash,
          selection:
            selection === null || selection === undefined
              ? null
              : {
                  start: selection.start,
                  end: selection.end,
                  ...(selection.wrapsOrigin === true ? { wrapsOrigin: true } : {}),
                },
          at: new Date().toISOString(),
        };
      } catch {
        // An editor mid-remount has no readable state; the answer stands without it.
        return undefined;
      }
    };
    const reg = (
      name: string,
      handler: (args: Record<string, unknown>) => AgentCommandOutcome | Promise<AgentCommandOutcome>,
    ): (() => void) =>
      registerAgentCommand(name, async (args: Record<string, unknown>): Promise<AgentCommandOutcome> => {
        const outcome = await handler(args);
        const captured = receipt();
        return captured === undefined ? outcome : { ...outcome, receipt: captured };
      });

    const disposers = [
      // C11-01: read the *current* document/selection/revision/fingerprint. The agent
      // never answers from a cached sample: this reads the live bridge on every call.
      reg("readState", () => {
        const notReady = ready();
        if (notReady !== null) return notReady;
        const state = bridgeOf()!.readCurrentState();
        const selection = state.selection;
        return {
          ok: true,
          detail:
            `${state.document.name}｜${state.document.sequence.length} bp｜${state.document.circular ? tr("环状") : tr("线状")}` +
            tr("｜revision={0}｜指纹 {1}", String(state.revision), state.sequenceHash) +
            tr("｜选区 {0}", selection === null || selection === undefined ? tr("无") : `${selection.start}-${selection.end}`),
        };
      }),

      reg("commands", () => ({ ok: true, detail: listAgentCommands().join(", ") })),
      reg("translation", async (args) => {
        const bridge = bridgeOf();
        if (!bridge) return { ok: false, error: tr("编辑器尚未就绪") };
        return executeTranslationDisplayCommand(args, {
          readUi: () => bridge.readCurrentState().editorUi,
          changeMode: (mode) => bridge.setTranslationMode(mode),
          report: async () => {
            const state = bridge.readCurrentState();
            const report = buildEditorContextReport(
              { document: state.document, selection: state.selection, sequenceHash: state.sequenceHash, editorUi: state.editorUi },
              editorContextExtrasRef.current,
            );
            if (!report || !(await reportEditorContext(report))) return false;
            editorContextSignatureRef.current = editorContextSignature(report);
            return true;
          },
        });
      }),
      // C11-03: what the editor refused, and why. A refused sender gets no reply, so
      // the host needs a way to see the refusal instead of guessing.
      reg("diagnostics", () => ({ ok: true, detail: JSON.stringify(agentCommandDiagnostics()) })),
      reg("view", (args) => {
        const notReady = ready();
        if (notReady !== null) return notReady;
        const view = String(args.view ?? "");
        if (view !== "map" && view !== "sequence" && view !== "both") {
          return { ok: false, error: tr("view 只能是 \"map\" / \"sequence\" / \"both\"") };
        }
        bridgeOf()!.setView(view);
        return { ok: true, detail: tr("视图已切换为 {0}", view) };
      }),
      reg("focus", (args) => {
        const notReady = ready();
        if (notReady !== null) return notReady;
        const start = Number(args.start);
        const end = Number(args.end);
        if (!Number.isFinite(start) || !Number.isFinite(end)) {
          return { ok: false, error: tr("需要 start 与 end（零基半开区间）") };
        }
        bridgeOf()!.setFocusRange({
          start,
          end,
          ...(args.wrapsOrigin === true ? { wrapsOrigin: true } : {}),
        });
        updateWorkspaceSelection(bridgeOf()!.readCurrentState().selection);
        return { ok: true, detail: tr("已定位到 {0}-{1}", start, end) };
      }),
      reg("clearFocus", () => {
        const notReady = ready();
        if (notReady !== null) return notReady;
        bridgeOf()!.setFocusRange(null);
        updateWorkspaceSelection(null);
        return { ok: true, detail: tr("已清除定位") };
      }),
      reg("undo", async () => {
        const notReady = ready();
        if (notReady !== null) return notReady;
        await bridgeOf()!.undo();
        return { ok: true, detail: tr("已撤销") };
      }),
      reg("redo", async () => {
        const notReady = ready();
        if (notReady !== null) return notReady;
        await bridgeOf()!.redo();
        return { ok: true, detail: tr("已重做") };
      }),
    ];
    const stopListening = listenForAgentCommands();
    return () => {
      stopListening();
      for (const dispose of disposers) dispose();
    };
  }, [updateWorkspaceSelection]);

  // C11-02: as soon as the document stops matching the version a pending patch was
  // proposed against (the human edited it, or a command changed it), the preview is
  // void: drop it and answer the host with a *rejected* receipt, so the agent
  // re-reads the state and proposes again — instead of blocking on a requestId that
  // will never be applied, and never overwriting the human edit.
  const armedBaseHashRef = useRef<string | null>(null);
  useEffect(() => {
    if (agentRequestId === null || applyingPreviewRef.current !== null) return;
    const base = armedBaseHashRef.current;
    if (base === null) return;
    const currentHash = workspace.doc === null ? null : fingerprintDocument(workspace.doc);
    if (currentHash === null || currentHash === base) return;
    workspace.rejectPendingPatch();
    livePatchPreviewRef.current = null;
    notifyPatchOutcome({
      requestId: agentRequestId,
      status: "rejected",
      detail: tr("文档在预览之后已变更：预览作废，请重新取状态再提议"),
    });
    setAgentRequestId(null);
  }, [agentRequestId, workspace.doc, workspace, notifyPatchOutcome]);

  const handleApplyProposedPatch = useCallback(async () => {
    if (applyingPreviewRef.current) return;
    receiptLedger.claim();
    armedBaseHashRef.current = null;
    const requestId = agentRequestId ?? "unknown";
    const live = livePatchPreviewRef.current;
    const reject = (errors: readonly string[]) => {
      if (livePatchPreviewRef.current === live) {
        workspace.setAgentApplyFailure(errors, true);
        livePatchPreviewRef.current = null;
        setAgentRequestId(current => current === requestId ? null : current);
      }
      notifyPatchOutcome({ requestId, status: "rejected", detail: errors.join("；"), errors: [...errors] });
    };
    if (!workspace.pendingPatch || !workspace.pendingPreview || !live ||
        live.requestId !== requestId || live.bridge !== commandBridgeRef.current) {
      reject([tr("预览已失效或编辑器已切换，请重新生成预览")]);
      return;
    }
    applyingPreviewRef.current = live;
    try {
      // Apply the original preview. Re-previewing here would hide revision
      // changes, while a workspace fallback could overwrite newer editor data.
      const result = isMcpApp
        ? await live.bridge.applyConfirmedPatch(live.preview, doc => commitMcpPreview(requestId, doc))
        : await live.bridge.applyConfirmedPatch(live.preview);
      if (!result.ok) {
        reject(result.errors.length ? result.errors : [tr("文档在预览之后已变化，补丁未应用")]);
        return;
      }
      notifyPatchOutcome({
        requestId,
        status: "applied",
        detail: tr("{0} bp（编辑器本体应用）", result.document.sequence.length),
        document: result.document,
      });
      if (livePatchPreviewRef.current === live) {
        livePatchPreviewRef.current = null;
        setAgentRequestId(current => current === requestId ? null : current);
      }
    } catch (error) {
      reject([error instanceof Error ? error.message : String(error)]);
    } finally {
      if (applyingPreviewRef.current === live) applyingPreviewRef.current = null;
    }
  }, [agentRequestId, workspace, notifyPatchOutcome, receiptLedger]);

  const handleRejectProposedPatch = useCallback(() => {
    const requestId = agentRequestId ?? "unknown";
    workspace.rejectPendingPatch();
    livePatchPreviewRef.current = null;
    if (agentRequestId !== null) notifyPatchOutcome({ requestId, status: "rejected", detail: tr("用户取消") });
    setAgentRequestId(null);
  }, [agentRequestId, workspace, notifyPatchOutcome]);

  const handleUpdateFeature = useCallback((feature: SequenceFeature) => {
    if (!workspace.doc) return;
    const updated = {
      ...workspace.doc,
      features: workspace.doc.features.map((item) => item.id === feature.id ? feature : item),
    };
    workspace.commitDocument(updated, `修改注释「${feature.name}」`, "annotation");
  }, [workspace]);

  const handleDeleteFeature = useCallback((id: string) => {
    if (!workspace.doc) return;
    const feature = workspace.doc.features.find((item) => item.id === id);
    if (!feature) return;
    const updated = {
      ...workspace.doc,
      features: workspace.doc.features.filter((item) => item.id !== id),
    };
    workspace.commitDocument(updated, `删除注释「${feature.name}」`, "annotation");
  }, [workspace]);

  const handleAddFeatureFromSelection = useCallback((input: NewFeatureInput) => {
    if (!workspace.doc || !workspace.selection) return;
    const selection = workspace.selection;
    const doc = workspace.doc;
    // A-BIO-004: an origin-spanning circular selection becomes a segments
    // feature ({start > end} + [{start, seqLen}, {0, end}]).
    if (selection.wrapsOrigin) {
      const sequenceLength = doc.sequence.length;
      const feature: SequenceFeature = {
        id: `feature_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name: input.name,
        type: input.type,
        start: selection.start,
        end: selection.end,
        strand: 1,
        qualifiers: {},
        segments: [
          { start: selection.start, end: sequenceLength },
          { start: 0, end: selection.end },
        ],
        ...(input.color ? { color: input.color } : {}),
      };
      workspace.commitDocument(
        { ...doc, features: [...doc.features, feature] },
        `添加注释「${feature.name}」`,
        "annotation",
      );
      return;
    }
    const feature: SequenceFeature = {
      id: `feature_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name: input.name,
      type: input.type,
      start: selection.start,
      end: selection.end,
      strand: 1,
      qualifiers: {},
      ...(input.color ? { color: input.color } : {}),
    };
    workspace.commitDocument(
      { ...workspace.doc, features: [...workspace.doc.features, feature] },
      `添加注释「${feature.name}」`,
      "annotation",
    );
  }, [workspace]);

  const handleSelectFeature = useCallback((feature: SequenceFeature) => {
    const doc = workspace.doc;
    if (!doc) return;
    const selection = fromFeatureSelection(feature, doc);
    if (selection) workspace.onSelectionChange(selection);
  }, [workspace]);

  // Save current project's file state before switching
  const saveCurrentProjectState = useCallback(() => {
    if (project.activeId && workspace.doc) {
      updateActiveProjectState(workspace.doc, workspace.filePath, workspace.isDirty, workspace.history);
    }
  }, [project.activeId, updateActiveProjectState, workspace.doc, workspace.filePath, workspace.isDirty, workspace.history]);

  const handleSaveProjectFile = useCallback(async () => {
    if (!workspace.doc || !project.activeId) {
      workspace.setStatus(tr("还没有可以保存的序列"), "error");
      return;
    }
    const snapshot = project.getPersistedState(
      workspace.doc,
      workspace.filePath,
      workspace.isDirty,
      workspace.history,
    );
    try {
      const path = await saveProjectFile(
        projectFileDefaultName(project.activeProject?.name ?? workspace.doc.name),
        serializeProjectFile(snapshot),
        projectFilePathRef.current,
      );
      if (path) {
        projectFilePathRef.current = path;
        workspace.setStatus(tr("工作区已保存（全部标签）"), "success");
      }
    } catch (error) {
      workspace.setStatus(error instanceof Error ? error.message : tr("保存工作区失败"), "error");
    }
  }, [project, workspace]);

  const applyLoadedProjectFile = useCallback((selected: { path: string | null; contents: string }) => {
    try {
      const imported = parseProjectFile(selected.contents);
      const active = project.importPersistedState(imported);
      if (!active) throw new Error(tr("这个工作区文件里没有可以打开的序列。"));
      projectFilePathRef.current = selected.path;
      workspace.setDoc(active.doc);
      workspace.setFilePath(active.filePath);
      workspace.setIsDirty(active.isDirty);
      workspace.replaceHistory(active.history);
      workspace.setStatus(tr("已打开工作区：{0}", active.name), "success");
    } catch (error) {
      workspace.setStatus(error instanceof Error ? error.message : tr("打开工作区失败"), "error");
    }
  }, [project, workspace]);

  const handleOpenProjectFile = useCallback(async () => {
    const selected = await openProjectFile().catch((error: unknown) => {
      workspace.setStatus(error instanceof Error ? error.message : tr("打开工作区失败"), "error");
      return null;
    });
    if (!selected) return;
    const hasUnsavedTabs = workspace.isDirty || project.projects.some((entry) => entry.id !== project.activeId && entry.isDirty);
    if (hasUnsavedTabs) {
      setPendingConfirm({
        title: tr("替换当前工作区"),
        message: tr("打开工作区文件会替换当前窗口里的全部序列标签，未保存的改动会丢失。确定继续吗？"),
        confirmLabel: tr("替换并打开"),
        onConfirm: () => applyLoadedProjectFile(selected),
      });
      return;
    }
    applyLoadedProjectFile(selected);
  }, [applyLoadedProjectFile, project, workspace]);

  // Create project: create and load
  const handleCreateProject = useCallback((name: string) => {
    saveCurrentProjectState();
    projectFilePathRef.current = null;
    const created = project.createProject(name);
    workspace.setDoc(created.doc);
    workspace.setFilePath(created.filePath);
    workspace.setIsDirty(created.isDirty);
    workspace.replaceHistory(created.history);
    if (isMcpApp) void notifyMcpTabActivated(created.id, created.doc, created.filePath);
  }, [project, workspace, saveCurrentProjectState]);

  // Switch project: save current state, load new
  const handleSwitchProject = useCallback((id: string) => {
    if (id === project.activeId) return;
    saveCurrentProjectState();
    const target = project.switchProject(id);
    if (target) {
      workspace.setDoc(target.doc);
      workspace.setFilePath(target.filePath);
      workspace.setIsDirty(target.isDirty);
      workspace.replaceHistory(target.history);
      if (isMcpApp) void notifyMcpTabActivated(target.id, target.doc, target.filePath);
    }
  }, [project, workspace, saveCurrentProjectState]);

  const handleOpenDocument = useCallback((doc: SequenceDocument, path: string) => {
    saveCurrentProjectState();
    projectFilePathRef.current = null;
    const opened = project.importDoc(doc, path);
    workspace.setDoc(opened.doc);
    workspace.setFilePath(opened.filePath);
    workspace.setIsDirty(opened.isDirty);
    workspace.replaceHistory(opened.history);
    if (isMcpApp) void notifyMcpTabActivated(opened.id, opened.doc, opened.filePath);
  }, [project, saveCurrentProjectState, workspace]);

  const handleCreateDerivedDocument = useCallback((doc: SequenceDocument) => {
    saveCurrentProjectState();
    projectFilePathRef.current = null;
    const created = project.createProject(doc.name || tr("派生序列"), doc, null, true);
    workspace.setDoc(created.doc);
    workspace.setFilePath(null);
    workspace.setIsDirty(true);
    workspace.replaceHistory(created.history);
    workspace.setStatus(tr("已新建派生序列，并加入序列文库"), "success");
    if (isMcpApp) void notifyMcpTabActivated(created.id, created.doc, null);
  }, [project, saveCurrentProjectState, workspace]);

  // Document lifecycle commands always preserve the live editor snapshot before
  // creating a new tab. Keep handlers current without re-registering the inbox.
  const documentCommandRef = useRef<(args: Record<string, unknown>) => ReturnType<typeof executeDocumentCommand>>(() => Promise.resolve({ ok: false, error: tr("编辑器尚未就绪") }));
  documentCommandRef.current = (args) => {
    let openedId: string | null = null;
    const sourceId = project.activeId;
    return executeDocumentCommand(args, {
      ready: () => documentCommandStateRef.current.activeId === sourceId && !documentCommandStateRef.current.blocked && !applyingPreviewRef.current &&
        (!workspace.doc?.sequence || commandBridgeRef.current !== null),
      read: () => commandBridgeRef.current?.readCurrentState().document ?? workspace.doc,
      open: (documents) => {
        const live = commandBridgeRef.current?.readCurrentState().document ?? workspace.doc;
        if (project.activeId && live) updateActiveProjectState(live, workspace.filePath, workspace.isDirty, workspace.history);
        projectFilePathRef.current = null;
        const first = documents[0]!;
        const entries = documents.length === 1
          ? [project.createProject(first.doc.name, first.doc, first.path, first.dirty)]
          : project.importDocs(documents.map(entry => entry.doc));
        const active = entries[0]!;
        openedId = active.id;
        workspace.setDoc(active.doc);
        workspace.setFilePath(active.filePath);
        workspace.setIsDirty(active.isDirty);
        workspace.replaceHistory(active.history);
      },
      report: async (doc) => {
        for (let attempt = 0; attempt < 40; attempt++) {
          await new Promise(resolve => window.setTimeout(resolve, 100));
          if (documentCommandStateRef.current.activeId !== openedId) continue;
          if (!doc.sequence) return true; // An empty new tab has no DNA context to bind.
          const state = commandBridgeRef.current?.readCurrentState();
          if (!state || fingerprintDocument(state.document) !== fingerprintDocument(doc)) continue;
          const report = buildEditorContextReport(state, editorContextExtrasRef.current);
          if (report && await reportEditorContext(report)) {
            editorContextSignatureRef.current = editorContextSignature(report);
            return documentCommandStateRef.current.activeId === openedId && commandBridgeRef.current?.readCurrentState().sequenceHash === state.sequenceHash;
          }
        }
        return false;
      },
    });
  };
  const documentCommandStateRef = useRef({ activeId: project.activeId, blocked: false });
  documentCommandStateRef.current = { activeId: project.activeId, blocked: workspace.isRestoring || project.isRestoring || Boolean(workspace.pendingPreview) };
  useEffect(() => registerAgentCommand("document", args => documentCommandRef.current(args)), []);

  const handleExtractSelection = useCallback(() => {
    if (!workspace.doc || !workspace.selection) return;
    const extracted = extractSelectionDocument(workspace.doc, workspace.selection);
    handleCreateDerivedDocument(extracted);
  }, [handleCreateDerivedDocument, workspace.doc, workspace.selection]);

  // Delete project
  const handleDeleteProject = useCallback((id: string) => {
    const deletingActive = project.activeId === id;
    const nextProject = deletingActive
      ? (project.projects.find((entry) => entry.id !== id) ?? null)
      : null;
    saveCurrentProjectState();
    if (isMcpApp) notifyMcpTabClosed(id);
    project.deleteProject(id);
    if (!deletingActive) return;
    if (nextProject) {
      workspace.setDoc(nextProject.doc);
      workspace.setFilePath(nextProject.filePath);
      workspace.setIsDirty(nextProject.isDirty);
      workspace.replaceHistory(nextProject.history);
      if (isMcpApp) void notifyMcpTabActivated(nextProject.id, nextProject.doc, nextProject.filePath);
    } else {
      // No projects left — clear workspace
      workspace.setDoc({ name: tr("空白序列"), sequence: "", circular: false, features: [] });
      workspace.setFilePath(null);
      workspace.setIsDirty(false);
    }
  }, [project, workspace, saveCurrentProjectState]);

  const handleCloseProjectTab = useCallback(async (id: string) => {
    const target = project.projects.find((entry) => entry.id === id);
    if (!target) return;
    if (target.isDirty) {
      setPendingConfirm({
        title: tr("关闭未保存序列"),
        message: tr("这个序列有未保存的改动，关闭标签页后这些改动会丢失。确定继续吗？"),
        confirmLabel: tr("丢弃并关闭"),
        onConfirm: () => handleDeleteProject(id),
      });
      return;
    }
    handleDeleteProject(id);
  }, [handleDeleteProject, project.projects]);

  // Sync workspace doc changes back to project
  useEffect(() => {
    if (initializedRef.current && workspace.doc && project.activeId) {
      updateActiveProjectState(workspace.doc, workspace.filePath, workspace.isDirty, workspace.history);
    }
  }, [workspace.doc, workspace.filePath, workspace.isDirty, workspace.history, project.activeId, updateActiveProjectState]);

  // Connect to MCP Apps host (Antigravity, Claude Desktop, ChatGPT, Goose, etc.)
  const mcpDocStateRef = useRef({
    tabId: project.activeId,
    doc: workspace.doc,
    selection: workspace.selection,
    filePath: workspace.filePath,
  });
  mcpDocStateRef.current = {
    tabId: project.activeId,
    doc: workspace.doc,
    selection: workspace.selection,
    filePath: workspace.filePath,
  };
  const mcpProjectRef = useRef({ project, workspace });
  mcpProjectRef.current = { project, workspace };

  useEffect(() => {
    if (!isMcpApp) return;
    const unsubState = subscribeMcpAppState(() => setMcpState(getMcpAppState()));
    const unsubCallbacks = registerMcpAppCallbacks({
      loadDocument: ({ docId, existingTabId, document, filePath, dirty }) => {
        const { project: proj, workspace: ws } = mcpProjectRef.current;
        // Save the currently active tab before switching so switching back preserves its edits.
        if (proj.activeId && ws.doc) {
          proj.updateActiveState(ws.doc, ws.filePath, ws.isDirty, ws.history);
        }
        // 1. Exact docId -> tabId match first (strict per-tab isolation).
        const byMappedTab = existingTabId
          ? proj.projects.find((entry) => entry.id === existingTabId)
          : undefined;
        // Unbound tabs are reusable only on an exact content match.
        const byUnboundMatch = byMappedTab
          ? undefined
          : proj.projects.find((entry) => {
              const bound = getDocIdForTab(entry.id);
              if (bound && bound !== docId) return false;
              return !entry.isDirty && fingerprintDocument(entry.doc) === fingerprintDocument(document)
                && (!filePath || entry.filePath === filePath);
            });
        const existing = byMappedTab ?? byUnboundMatch;
        if (existing) {
          proj.switchProject(existing.id);
          ws.setDoc(document);
          ws.setFilePath(filePath ?? existing.filePath ?? null);
          ws.setIsDirty(Boolean(dirty));
          ws.replaceHistory(existing.history);
          return existing.id;
        }
        // Drop any empty placeholder tab on first load so the user lands directly on the construct
        const emptyPlaceholder = proj.projects.length === 1 && proj.projects[0]!.doc.sequence === "" ? proj.projects[0] : null;
        const created = proj.createProject(document.name, document, filePath ?? null, Boolean(dirty));
        if (emptyPlaceholder) proj.deleteProject(emptyPlaceholder.id);
        ws.setDoc(created.doc);
        ws.setFilePath(created.filePath);
        ws.setIsDirty(created.isDirty);
        ws.replaceHistory(created.history);
        return created.id;
      },
      getCurrent: () => mcpDocStateRef.current,
    });
    void ensureMcpAppConnected();
    return () => {
      unsubState();
      unsubCallbacks();
    };
  }, []);

  // Immediately mint an independent server docId whenever an unbound tab receives a sequence
  // (e.g. Paste Sequence, Use pUC19 Demo, browser upload, or derived construct).
  useEffect(() => {
    if (!isMcpApp || !mcpState.connected || !project.activeId || !workspace.doc?.sequence) return;
    if (getDocIdForTab(project.activeId)) return;
    void notifyMcpTabActivated(project.activeId, workspace.doc, workspace.filePath);
  }, [mcpState.connected, project.activeId, workspace.doc, workspace.filePath]);

  const handleSendSelectionToChat = useCallback(async () => {
    try {
      const res = await sendSelectionToModelContext();
      workspace.setStatus(res.detail, res.ok ? "success" : "error");
    } catch (error) {
      workspace.setStatus(error instanceof Error ? error.message : String(error), "error");
    }
  }, [workspace]);

  const handleQuickAskAi = useCallback(async (preset: QuickAskPreset) => {
    setAiMenuOpen(false);
    try {
      const res = await askAgentAboutSelection(preset);
      workspace.setStatus(res.detail, res.ok ? "success" : "error");
    } catch (error) {
      workspace.setStatus(error instanceof Error ? error.message : String(error), "error");
    }
  }, [workspace]);

  useLayoutEffect(() => {
    if (!aiMenuOpen || !aiMenuTriggerRef.current) {
      setAiMenuStyle(undefined);
      return;
    }
    const updatePos = () => {
      const rect = aiMenuTriggerRef.current?.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) return;
      const menuW = Math.min(248, Math.max(200, window.innerWidth - 16));
      const left = Math.max(8, Math.min(rect.right - menuW, window.innerWidth - menuW - 8));
      const top = Math.min(rect.bottom + 6, Math.max(8, window.innerHeight - 200));
      setAiMenuStyle({ position: "fixed", top: `${top}px`, left: `${left}px`, width: `${menuW}px`, zIndex: 2000 });
    };
    updatePos();
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [aiMenuOpen]);

  useEffect(() => {
    if (!aiMenuOpen) return;
    const onDown = (event: PointerEvent) => {
      const t = event.target as Node;
      if (!aiMenuTriggerRef.current?.contains(t) && !aiMenuPopoverRef.current?.contains(t)) {
        setAiMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAiMenuOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [aiMenuOpen]);

  return (
    <div className="app-shell workbench">
      {!embedded && <AppBar component="header" position="static" elevation={0} color="transparent" className="top-bar">
        <Toolbar disableGutters className="top-bar__toolbar">
          <Tooltip title={sidebarOpen ? tr("隐藏序列文库") : tr("显示序列文库")}>
            <IconButton
              size="small"
              className="top-bar__icon-button"
              ref={sidebarToggleRef}
              onClick={() => setSidebarOpen((value) => !value)}
              aria-label={sidebarOpen ? tr("隐藏序列文库") : tr("显示序列文库")}
              aria-pressed={sidebarOpen}
            >
              {sidebarOpen ? <PanelLeftClose aria-hidden="true" /> : <PanelLeft aria-hidden="true" />}
            </IconButton>
          </Tooltip>
          <Box className="top-bar__brand">
            <span className="top-bar__title">GeneCode</span>
          </Box>
          <Stack direction="row" alignItems="center" spacing={1} className="top-bar__document">
            <span className="top-bar__status">
              {tr("分子设计工作台")}
            </span>
            {workspace.doc && (
              <Tooltip title={project.saveError || workspace.saveError ? tr("自动保存失败，最近的改动可能没有存到本机，请先点「导出恢复副本」。") : tr("改动会自动保存在这台电脑上；要写入文件，请用「保存」。")}>
                <Chip
                  size="small"
                  variant="outlined"
                  className={`top-bar__save-state${
                    project.saveError || workspace.saveError
                      ? " top-bar__save-state--error"
                      : workspace.isDirty
                        ? " top-bar__save-state--dirty"
                        : ""
                  }`}
                  label={saveStateChipLabel({ hasError: Boolean(project.saveError || workspace.saveError), filePath: workspace.filePath, isDirty: workspace.isDirty })}
                />
              </Tooltip>
            )}
            {(project.saveError || workspace.saveError) && (
              <Button size="small" color="error" variant="outlined" className="top-bar__recover-export" onClick={handleSaveProjectFile}>
                {tr("导出恢复副本")}
              </Button>
            )}
          </Stack>
          <Tooltip title={tr("设置")}>
            <IconButton size="small" className="top-bar__settings" onClick={() => setShowSettings(!showSettings)} aria-label={tr("设置")} aria-expanded={showSettings}>
              <Settings aria-hidden="true" />
            </IconButton>
          </Tooltip>
        </Toolbar>
      </AppBar>}
      {showSettings && <SettingsPanel onClose={() => setShowSettings(false)} />}
      <div className="app-body">
        {sidebarOpen && (
          <>
            <button
              type="button"
              className="sidebar-scrim"
              onClick={() => setSidebarOpen(false)}
              aria-label={tr("关闭序列文库")}
            />
            <Sidebar
              doc={workspace.doc}
              selection={workspace.selection}
              projects={project.projects}
              activeId={project.activeId}
              activeSection={sidebarSection}
              onActiveSectionChange={setSidebarSection}
              onCreateProject={handleCreateProject}
              onOpenProject={handleOpenProjectFile}
              onSaveProject={handleSaveProjectFile}
              onSwitchProject={handleSwitchProject}
              onRenameProject={project.renameProject}
              onDeleteProject={handleDeleteProject}
              onSelectFeature={handleSelectFeature}
              onUpdateFeature={handleUpdateFeature}
              onDeleteFeature={handleDeleteFeature}
              onAddFeatureFromSelection={handleAddFeatureFromSelection}
              onExtractSelection={handleExtractSelection}
              history={workspace.history}
              onRestoreHistory={workspace.restoreHistoryEntry}
              onClearHistory={workspace.clearHistory}
            />
          </>
        )}
        <main className="main-area" aria-label={tr("序列工作区")}>
          {workspace.pendingPreview !== null && (
            <div className="agent-patch-bar" role="status">
              <span className="agent-patch-bar__text">
                {workspace.pendingPreview.errors.length > 0 ? (
                  <>
                    <b>{tr("Agent 提议的改动无法应用")}</b>
                    <span className="agent-patch-bar__detail">{workspace.pendingPreview.errors.join("；")}</span>
                  </>
                ) : (
                  <>
                    <b>{workspace.pendingPreview.title || tr("Agent 提议的序列改动")}</b>
                    <span className="agent-patch-bar__detail">
                      {workspace.pendingPreview.summary ||
                        `${workspace.pendingPreview.beforeLength} → ${workspace.pendingPreview.afterLength ?? "?"} bp`}
                      {workspace.pendingPreview.warnings.length > 0
                        ? tr("（提示：{0}）", workspace.pendingPreview.warnings.join("；"))
                        : ""}
                    </span>
                    <PatchChangeList operations={workspace.pendingPreview.operations} />
                  </>
                )}
              </span>
              {workspace.pendingPreview.errors.length === 0 && (
                <button type="button" className="agent-patch-bar__primary" onClick={handleApplyProposedPatch}>
                  {tr("应用为新版本")}
                </button>
              )}
              <button type="button" className="agent-patch-bar__ghost" onClick={handleRejectProposedPatch}>
                {tr("取消")}
              </button>
            </div>
          )}
      <div className="workspace-document-header">
      {embedded && (project.saveError || workspace.saveError) && <div className="gc-recovery" role="alert">
        <span>{tr("自动保存失败")}</span><button type="button" onClick={handleSaveProjectFile}>{tr("导出恢复副本")}</button>
      </div>}
      <nav className="document-tabs" aria-label={tr("已打开序列")}>
        {embedded && <button type="button" className="gc-library-toggle" ref={sidebarToggleRef}
          aria-label={sidebarOpen ? tr("隐藏序列文库") : tr("显示序列文库")} title={tr("序列文库")} aria-pressed={sidebarOpen}
          onClick={() => setSidebarOpen(value => !value)}>
          {sidebarOpen ? <PanelLeftClose aria-hidden="true" /> : <PanelLeft aria-hidden="true" />}
        </button>}
        <div className="document-tabs__list">
          {project.projects.map((entry) => (
            <div
              key={entry.id}
              className={`document-tab${entry.id === project.activeId ? " document-tab--active" : ""}`}
            >
              <button
                type="button"
                className="document-tab__select"
                onClick={() => handleSwitchProject(entry.id)}
                aria-current={entry.id === project.activeId ? "page" : undefined}
                title={tr("切换到「{0}」", entry.name)}
              >
                <FileText aria-hidden="true" />
                <span className="document-tab__name">{entry.name}</span>
                <span className="document-tab__meta">
                  {entry.doc.sequence.length.toLocaleString()} bp · {entry.doc.circular ? tr("环状") : tr("线性")}
                </span>
                {entry.isDirty && <span className="document-tab__dirty" aria-label={tr("未保存更改")}>●</span>}
              </button>
              {project.projects.length > 1 && (
                <button
                  type="button"
                  className="document-tab__close"
                  onClick={() => void handleCloseProjectTab(entry.id)}
                  aria-label={tr("关闭「{0}」", entry.name)}
                  title={tr("关闭「{0}」", entry.name)}
                >
                  <X aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="document-tabs__new"
            onClick={() => handleCreateProject(tr("序列 {0}", project.projects.length + 1))}
            aria-label={tr("新建序列标签页")}
            title={tr("新建序列")}
          >
            <Plus aria-hidden="true" />
          </button>
        </div>
        <LanguagePicker compact />
      </nav>
      <div
        id="document-toolbar-slot"
        className="doc-toolbar-row"
        role="region"
        aria-label={tr("序列命令")}
      />
      {isMcpApp && (mcpState.canUpdateModelContext || mcpState.canSendMessage) && workspace.doc?.sequence && (
        <div className="gc-mcp-actions" role="group" aria-label={tr("MCP 协同操作")}>
          {mcpState.reference && (
            <button type="button" className="gc-mcp-btn" aria-label={tr("清除引用")}
              title={tr("已固定第 {0}–{1} 位。点击清除引用", mcpState.reference.start + 1, mcpState.reference.end)}
              onClick={() => void clearMcpReference()
                .then(() => workspace.setStatus(tr("已清除本地引用"), "success"))
                .catch(() => workspace.setStatus(tr("引用已变化，请刷新后重试"), "error"))}>
              {mcpState.reference.stale ? tr("旧版引用") : (mcpState.reference.active ? tr("已引用") : tr("其他标签"))} {mcpState.reference.length} bp ×
            </button>
          )}
          <div className="gc-mcp-split">
            {mcpState.canUpdateModelContext && (
              <button
                type="button"
                className="gc-mcp-btn gc-mcp-btn--accent"
                onClick={() => void handleSendSelectionToChat()}
                title={mcpState.codex ? tr("将引用加入 Codex 草稿") : mcpState.workBuddy ? tr("将引用加入 WorkBuddy 草稿") : mcpState.companion ? (mcpState.paired ? tr("固定引用，供配对客户端读取") : tr("固定引用，供当前 Agent 读取")) : tr("把当前选区或序列上下文附到下一条对话")}
              >
                <Send aria-hidden="true" size={12} />
                <span>{workspace.selection && workspace.selection.start !== workspace.selection.end ? tr("引用选区") : tr("引用序列")}</span>
              </button>
            )}
            {mcpState.canSendMessage && (
              <button
                type="button"
                ref={aiMenuTriggerRef}
                className={`gc-mcp-btn gc-mcp-btn--accent${mcpState.canUpdateModelContext ? " gc-mcp-btn--split-caret" : ""}`}
                onClick={() => setAiMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={aiMenuOpen}
                aria-label={tr("快捷发送到对话")}
                title={tr("一键发给左侧对话（解读 / 引物 / 突变 / sgRNA）")}
              >
                {!mcpState.canUpdateModelContext && <span>{tr("问 AI")}</span>}
                <ChevronDown aria-hidden="true" size={13} />
              </button>
            )}
          </div>
          {aiMenuOpen && createPortal(
            <div className="gc-ai-menu" role="menu" aria-label={tr("对话联动快捷操作")} ref={aiMenuPopoverRef} style={aiMenuStyle}>
              <div className="gc-ai-menu__header">
                {workspace.selection && workspace.selection.start !== workspace.selection.end
                  ? tr("基于当前选区 ({0} bp)", Math.abs(workspace.selection.end - workspace.selection.start))
                  : tr("基于当前序列 ({0})", workspace.doc.name)}
              </div>
              <button type="button" role="menuitem" className="gc-ai-menu__item" onClick={() => void handleQuickAskAi("explain")}>
                <Sparkles aria-hidden="true" size={14} />
                <span><b>{tr("解读特征与结构")}</b><small>{tr("分析阅读框、调控元件与克隆位点")}</small></span>
              </button>
              <button type="button" role="menuitem" className="gc-ai-menu__item" onClick={() => void handleQuickAskAi("pcr")}>
                <TestTube2 aria-hidden="true" size={14} />
                <span><b>{tr("设计 PCR 引物")}</b><small>{tr("计算 Tm 并直接标在序列图谱上")}</small></span>
              </button>
              <button type="button" role="menuitem" className="gc-ai-menu__item" onClick={() => void handleQuickAskAi("mutagenesis")}>
                <Scissors aria-hidden="true" size={14} />
                <span><b>{tr("设计突变 / 位点改造")}</b><small>{tr("生成可确认的序列补丁推送到编辑器")}</small></span>
              </button>
              <button type="button" role="menuitem" className="gc-ai-menu__item" onClick={() => void handleQuickAskAi("sgrna")}>
                <Dna aria-hidden="true" size={14} />
                <span><b>{tr("设计 CRISPR sgRNA")}</b><small>{tr("评估脱靶并高亮推荐靶点")}</small></span>
              </button>
            </div>,
            document.body,
          )}
        </div>
      )}
      {embedded && <div className="gc-canvas-command-slot" ref={setViewToolbarTarget} />}
          </div>

          <Editor
            viewToolbarTarget={embedded ? viewToolbarTarget : undefined}
            doc={workspace.doc}
            isRestoring={workspace.isRestoring || project.isRestoring}
            filePath={workspace.filePath}
            basename={workspace.basename}
            isDirty={workspace.isDirty}
            remountKey={workspace.remountKey}
            status={workspace.status}
            statusType={workspace.statusType}
            setDoc={workspace.setDoc}
            setFilePath={workspace.setFilePath}
            setIsDirty={workspace.setIsDirty}
            setStatus={workspace.setStatus}
            onOveCommit={workspace.onOveCommit}
            onOveError={workspace.onOveError}
            onAgentCommit={handleAgentCommit}
            onFileOpen={handleOpenDocument}
            onSelectionChange={workspace.onSelectionChange}
            selection={workspace.selection}
            onNew={() => handleCreateProject(tr("序列 {0}", project.projects.length + 1))}
            onImport={(doc) => {
              saveCurrentProjectState();
              projectFilePathRef.current = null;
              const imported = project.importDoc(doc);
              workspace.setDoc(imported.doc);
              workspace.setFilePath(imported.filePath);
              workspace.setIsDirty(imported.isDirty);
              workspace.replaceHistory(imported.history);
              if (isMcpApp) void notifyMcpTabActivated(imported.id, imported.doc, imported.filePath);
            }}
            onImportMulti={(docs) => {
              saveCurrentProjectState();
              projectFilePathRef.current = null;
              const imported = project.importDocs(docs);
              const first = imported[0];
              if (first) {
                workspace.setDoc(first.doc);
                workspace.setFilePath(first.filePath);
                workspace.setIsDirty(first.isDirty);
                workspace.replaceHistory(first.history);
                if (isMcpApp) void notifyMcpTabActivated(first.id, first.doc, first.filePath);
              }
            }}
            onOpenPanel={(section) => {
              setSidebarOpen(true);
              setSidebarSection(section);
            }}
            onUndo={workspace.undoDocument}
            onRedo={workspace.redoDocument}
            canUndo={workspace.history.length > 0}
            canRedo={workspace.redoStack.length > 0}
            onCommitDocument={(doc, label, source) => workspace.commitDocument(doc, label, source)}
            onCreateDerivedDocument={handleCreateDerivedDocument}
            commandBridgeRef={commandBridgeRef}
            getDocumentRevision={() => documentRevisionRef.current}
            validationMarkers={validationMarkers}
            patchDiffMarkers={patchDiffMarkers}
          />
        </main>
      </div>
      {pendingConfirm && (
        <ConfirmDialog
          title={pendingConfirm.title}
          message={pendingConfirm.message}
          confirmLabel={pendingConfirm.confirmLabel}
          cancelLabel={tr("返回")}
          danger
          onConfirm={() => {
            const action = pendingConfirm.onConfirm;
            setPendingConfirm(null);
            action();
          }}
          onCancel={() => setPendingConfirm(null)}
        />
      )}
    </div>
  );
}

export default App;
