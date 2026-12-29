/**
 * Shared workspace hook for the editor shell.
 *
 * Owns canonical document, file state, dirty flag, the pending patch/preview
 * under review, and one-step revert capability.
 */

import { tr } from "../i18n/messages";
import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import type { SequenceDocument, SequenceSelection } from "../types";
import type { PatchPreview, SequencePatch } from "../agent/patchTypes";
import { fingerprintDocument } from "../agent/fingerprint";
import { parseAndValidatePatch } from "../agent/patchEngine";
import { buildPreview } from "../agent/preview";
import { loadWorkspace, parsePersistedWorkspace, saveWorkspace } from "./workspacePersistence";
import { readDurable, writeDurable } from "./durablePersistence";
import { isMcpAppRuntime } from "../platform/runtime";
import { displayHistoryLabel } from "./historyLabel";
import {
  MAX_DOCUMENT_HISTORY,
  appendDocumentHistory,
  copyHistoryDocument,
  createDocumentHistoryEntry,
  type DocumentHistoryEntry,
  type DocumentHistorySource,
} from "./documentHistory";

export interface WorkspaceState {
  doc: SequenceDocument | null;
  /** True until the IndexedDB mirror has either recovered or been ruled out. */
  isRestoring: boolean;
  filePath: string | null;
  basename: string | null;
  isDirty: boolean;
  remountKey: number;
  status: string | null;
  statusType: "success" | "error" | null;
  /** Last autosave failure message, or null when the last save succeeded. */
  saveError: string | null;
  currentHash: string | null;
  /** The normalized patch that produced pendingPreview. Never use raw Agent input here. */
  pendingPatch: SequencePatch | null;
  pendingPreview: PatchPreview | null;
  revertDocument: SequenceDocument | null;
  selection: SequenceSelection | null;
  history: DocumentHistoryEntry[];
  /**
   * A-STATE-001: entries popped by undoDocument(), re-applied by redoDocument().
   * The canonical operation log is the single undo/redo source; the engine's
   * internal VE_UNDO stack is never reached (hotkeys/toolbar route here).
   */
  redoStack: DocumentHistoryEntry[];
}

/** Minimal context required for the canonical Agent commit boundary. */
export interface WorkspaceAgentCommitContext {
  readonly patch: SequencePatch;
  readonly preview: PatchPreview;
  readonly currentDocument?: SequenceDocument;
  /** The live OVE instance already received this document through the bridge. */
  readonly editorAlreadySynchronized?: boolean;
}

export interface WorkspaceActions {
  setDoc: (doc: SequenceDocument) => void;
  setFilePath: (path: string | null) => void;
  setIsDirty: (dirty: boolean) => void;
  setStatus: (msg: string | null, type: "success" | "error" | null) => void;
  remountOve: () => void;
  onOveCommit: (saved: SequenceDocument) => void;
  onOveError: (errors: readonly string[]) => void;
  onFileOpen: (doc: SequenceDocument, path: string) => void;
  onSelectionChange: (selection: SequenceSelection | null) => void;
  commitDocument: (
    doc: SequenceDocument,
    label: string,
    source?: DocumentHistorySource,
  ) => SequenceDocument;
  /** Commit a bridge-confirmed Agent result as source=agent. */
  commitAgentDocument: (
    doc: SequenceDocument,
    context?: WorkspaceAgentCommitContext,
  ) => SequenceDocument;
  restoreHistoryEntry: (
    id: string,
    version?: "before" | "after",
  ) => SequenceDocument | null;
  /** Undo the most recent canonical operation (Cmd/Ctrl+Z). */
  undoDocument: () => SequenceDocument | null;
  /** Redo the last undone operation (Cmd/Ctrl+Shift+Z / Cmd/Ctrl+Y). */
  redoDocument: () => SequenceDocument | null;
  clearHistory: () => void;
  replaceHistory: (history: DocumentHistoryEntry[]) => void;
  loadPatchPreview: (patch: unknown, reportErrors?: (errors: readonly string[]) => void, editorDocument?: SequenceDocument) => boolean;
  applyPendingPatch: () => SequenceDocument | null;
  setAgentApplyFailure: (errors: readonly string[], clearPreview?: boolean) => void;
  rejectPendingPatch: () => void;
  revertLastAgentChange: () => SequenceDocument | null;
}

function getBasename(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] ?? path;
}

function makeErrorPreview(
  doc: SequenceDocument,
  errors: string[],
  patchId = "invalid",
  title = tr("补丁无效"),
  summary = tr("补丁内容不是有效的对象"),
): PatchPreview {
  return {
    patchId,
    title,
    summary,
    baseHash: "",
    proposedHash: null,
    beforeLength: doc.sequence.length,
    afterLength: null,
    operations: [],
    affectedFeatures: [],
    warnings: [],
    errors,
    proposedDocument: null,
  };
}

export function useWorkspace(): WorkspaceState & WorkspaceActions {
  const mcpApp = isMcpAppRuntime();
  const [restored] = useState(() => (mcpApp ? null : loadWorkspace()));
  const [doc, setDocRaw] = useState<SequenceDocument | null>(restored?.doc ?? null);
  const [filePath, setFilePathRaw] = useState<string | null>(restored?.filePath ?? null);
  const [isDirty, setIsDirty] = useState(restored?.isDirty ?? false);
  const [remountKey, setRemountKey] = useState(0);
  const [status, setStatusRaw] = useState<string | null>(null);
  const [statusType, setStatusTypeRaw] = useState<"success" | "error" | null>(null);
  const [pendingPatch, setPendingPatch] = useState<SequencePatch | null>(null);
  const [pendingPreview, setPendingPreview] = useState<PatchPreview | null>(null);
  const [revertDocument, setRevertDocument] = useState<SequenceDocument | null>(null);
  const [selection, setSelection] = useState<SequenceSelection | null>(null);
  const [history, setHistory] = useState<DocumentHistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<DocumentHistoryEntry[]>([]);
  // A-DATA-001: autosave result surfaced so the UI never claims "Saved" on a
  // failed write. null = last write succeeded (or nothing to persist yet).
  const [saveError, setSaveError] = useState<string | null>(null);
  const [durableHydrated, setDurableHydrated] = useState(
    () => mcpApp || restored !== null || import.meta.env.MODE === "test",
  );
  const docRef = useRef<SequenceDocument | null>(doc);
  const pendingPatchRef = useRef<SequencePatch | null>(pendingPatch);
  const pendingPreviewRef = useRef<PatchPreview | null>(pendingPreview);
  // The live editor owns the base reported to the host. Keep that snapshot separate
  // from the workspace copy; previewing must not mutate either document.
  const pendingEditorDocumentRef = useRef<SequenceDocument | null>(null);
  const pendingWorkspaceHashRef = useRef<string | null>(null);
  docRef.current = doc;
  pendingPatchRef.current = pendingPatch;
  pendingPreviewRef.current = pendingPreview;

  // Recover from the transactional IndexedDB mirror when localStorage is
  // unavailable/corrupt. Never overwrite a document opened by the user while
  // the asynchronous recovery is in flight.
  useEffect(() => {
    if (durableHydrated) return;
    let cancelled = false;
    void readDurable<ReturnType<typeof loadWorkspace>>("workspace").then((record) => {
      if (cancelled) return;
      const recovered = parsePersistedWorkspace(record?.payload);
      if (recovered && !docRef.current) {
        docRef.current = recovered.doc;
        setDocRaw(recovered.doc);
        setFilePathRaw(recovered.filePath);
        setIsDirty(recovered.isDirty);
        setRemountKey((key) => key + 1);
      }
      setDurableHydrated(true);
    });
    return () => { cancelled = true; };
  }, [durableHydrated]);

  const basename = useMemo(() => {
    if (!filePath) return null;
    return getBasename(filePath);
  }, [filePath]);

  const currentHash = useMemo(() => {
    if (!doc) return null;
    return fingerprintDocument(doc);
  }, [doc]);

  useEffect(() => {
    if (!doc || !durableHydrated || mcpApp) return;
    const payload = {
      schemaVersion: 1,
      version: 1,
      savedAt: Date.now(),
      doc,
      filePath,
      isDirty,
    } as const;
    const result = saveWorkspace(payload);
    if (result.ok) {
      if (import.meta.env.MODE !== "test") setSaveError(null);
    } else {
      setSaveError(result.message);
    }
    if (result.ok) {
      void writeDurable("workspace", payload, payload.savedAt).catch((error: unknown) => {
        setSaveError(`Durable autosave failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }, [doc, durableHydrated, filePath, isDirty, mcpApp]);

  const setDoc = useCallback((d: SequenceDocument) => {
    // A document/project switch invalidates both the proposal and the one-step
    // Agent revert snapshot. Neither belongs to the newly active document.
    const previous = docRef.current;
    docRef.current = d;
    pendingPatchRef.current = null;
    pendingPreviewRef.current = null;
    setPendingPatch(null);
    setPendingPreview(null);
    setRevertDocument(null);
    // Force OVE remount when the document content identity changes. Compare the
    // full fingerprint (name + sequence + features) instead of name/sequence
    // alone, so switching between two projects that share a name and sequence
    // but carry different annotations reloads the editor instead of showing
    // stale features. The comparison runs outside the state updater to keep the
    // updater pure under Strict Mode.
    if (previous && fingerprintDocument(previous) !== fingerprintDocument(d)) {
      setRemountKey((k) => k + 1);
    }
    setDocRaw(d);
    setSelection(null);
    setHistory([]);
    setRedoStack([]);
  }, []);

  const setFilePath = useCallback((p: string | null) => {
    setFilePathRaw(p);
  }, []);

  const setStatus = useCallback(
    (msg: string | null, type: "success" | "error" | null) => {
      setStatusRaw(msg);
      setStatusTypeRaw(type);
    },
    [],
  );

  const remountOve = useCallback(() => {
    setRemountKey((k) => k + 1);
    setSelection(null);
  }, []);

  const onOveCommit = useCallback(
    (saved: SequenceDocument) => {
      if (doc) {
        const entry = createDocumentHistoryEntry(
          doc,
          saved,
          "手动编辑序列",
          "manual",
        );
        setHistory((current) => appendDocumentHistory(current, entry));
      }
      setDocRaw(saved);
      setIsDirty(true);
      setRedoStack([]);
      // Manual OVE commit clears pending/revert state
      pendingPatchRef.current = null;
      setPendingPatch(null);
      pendingPreviewRef.current = null;
      setPendingPreview(null);
      setRevertDocument(null);
      setSelection(null);
      setStatusRaw(tr("已记录这次编辑"));
      setStatusTypeRaw("success");
    },
    [doc],
  );

  const onOveError = useCallback((errors: readonly string[]) => {
    setStatusRaw(errors[0] ?? tr("编辑没有成功"));
    setStatusTypeRaw("error");
  }, []);

  const onFileOpen = useCallback(
    (newDoc: SequenceDocument, path: string) => {
      docRef.current = newDoc;
      setDocRaw(newDoc);
      setFilePathRaw(path);
      setIsDirty(false);
      setRemountKey((k) => k + 1);
      setStatusRaw(null);
      setStatusTypeRaw(null);
      // File open clears Agent state and selection
      pendingPatchRef.current = null;
      setPendingPatch(null);
      pendingPreviewRef.current = null;
      setPendingPreview(null);
      setRevertDocument(null);
      setSelection(null);
      setRedoStack([]);
      setHistory([]);
    },
    [],
  );

  const onSelectionChange = useCallback((sel: SequenceSelection | null) => {
    setSelection(sel);
  }, []);

  const commitDocument = useCallback((
    nextDoc: SequenceDocument,
    label: string,
    source: DocumentHistorySource = "manual",
  ): SequenceDocument => {
    if (doc) {
      const entry = createDocumentHistoryEntry(doc, nextDoc, label, source);
      setHistory((current) => appendDocumentHistory(current, entry));
      if (!entry) return doc;
    }
    setDocRaw(copyHistoryDocument(nextDoc));
    setIsDirty(true);
    setRemountKey((key) => key + 1);
    setRedoStack([]);
    setPendingPreview(null);
    setPendingPatch(null);
    pendingPatchRef.current = null;
    pendingPreviewRef.current = null;
    setRevertDocument(null);
    setSelection(null);
    setStatusRaw(label);
    setStatusTypeRaw("success");
    return nextDoc;
  }, [doc]);

  const commitAgentDocument = useCallback((
    nextDoc: SequenceDocument,
    context?: WorkspaceAgentCommitContext,
  ): SequenceDocument => {
    const workspaceDocument = docRef.current;
    const currentDoc = pendingEditorDocumentRef.current ?? workspaceDocument;
    const expectedPatch = pendingPatchRef.current;
    const expectedPreview = pendingPreviewRef.current;
    if (!currentDoc || !workspaceDocument || !expectedPatch || !expectedPreview) {
      throw new Error(tr("没有可以应用的预览，请重新生成补丁预览"));
    }
    if (pendingWorkspaceHashRef.current !== fingerprintDocument(workspaceDocument)) {
      throw new Error(tr("预览已失效（工作区文档已变化），补丁未应用"));
    }
    if (pendingEditorDocumentRef.current && !context?.editorAlreadySynchronized) {
      throw new Error(tr("实时编辑器预览必须通过原编辑器确认，不能回退写入旧文档"));
    }

    const currentHashNow = fingerprintDocument(currentDoc);
    if (expectedPreview.baseHash !== currentHashNow) {
      throw new Error(tr("预览已失效（文档已变化），补丁未应用"));
    }

    if (context) {
      if (
        context.patch.id !== expectedPatch.id ||
        context.patch.baseHash !== expectedPatch.baseHash ||
        JSON.stringify(context.patch) !== JSON.stringify(expectedPatch)
      ) {
        throw new Error(tr("预览与待应用的补丁对不上，请重新生成预览"));
      }
      if (
        context.currentDocument &&
        fingerprintDocument(context.currentDocument) !== currentHashNow
      ) {
        throw new Error(tr("预览已失效：编辑器里的序列已经变化"));
      }
      if (
        context.preview.baseHash !== currentHashNow ||
        (context.preview.proposedHash !== null &&
          context.preview.proposedHash !== fingerprintDocument(nextDoc))
      ) {
        throw new Error(tr("预览与提议的序列对不上，请重新生成预览"));
      }
    }

    if (
      expectedPreview.proposedHash !== null &&
      expectedPreview.proposedHash !== fingerprintDocument(nextDoc)
    ) {
      throw new Error(tr("预览与提议的序列对不上，请重新生成预览"));
    }

    const entry = createDocumentHistoryEntry(
      currentDoc,
      nextDoc,
      expectedPreview.title || "已应用的补丁",
      "agent",
    );
    if (!entry) throw new Error(tr("这个补丁没有改变序列"));

    setHistory((current) => appendDocumentHistory(current, entry));
    setRevertDocument(copyHistoryDocument(currentDoc));
    docRef.current = copyHistoryDocument(nextDoc);
    setDocRaw(docRef.current);
    setIsDirty(true);
    setRedoStack([]);
    if (!context?.editorAlreadySynchronized) {
      setRemountKey((k) => k + 1);
    }
    pendingPatchRef.current = null;
    setPendingPatch(null);
    pendingPreviewRef.current = null;
    setPendingPreview(null);
    setSelection(null);
    // A-MAINT-002: no agent lives here any more; the status must not claim one.
    setStatusRaw(tr("补丁已应用"));
    setStatusTypeRaw("success");
    return nextDoc;
  }, []);

  const restoreHistoryEntry = useCallback((
    id: string,
    version: "before" | "after" = "before",
  ): SequenceDocument | null => {
    if (!doc) return null;
    const selected = history.find((entry) => entry.id === id);
    if (!selected) return null;
    const target = copyHistoryDocument(selected[version]);
    const restoreEntry = createDocumentHistoryEntry(
      doc,
      target,
      `恢复为「${displayHistoryLabel(selected.label)}」之${version === "before" ? "前" : "后"}的版本`,
      "history",
    );
    if (!restoreEntry) return doc;

    setHistory((current) => appendDocumentHistory(current, restoreEntry));
    setDocRaw(target);
    setIsDirty(true);
    setRemountKey((key) => key + 1);
    setRedoStack([]);
    pendingPatchRef.current = null;
    setPendingPatch(null);
    pendingPreviewRef.current = null;
    setPendingPreview(null);
    setRevertDocument(null);
    setSelection(null);
    setStatusRaw(tr("已恢复到所选的历史版本"));
    setStatusTypeRaw("success");
    return target;
  }, [doc, history]);

  /**
   * A-STATE-001: canonical undo. Pops the most recent operation from the
   * timeline (no new "history" entry — undoing is not an operation) and moves
   * it onto the redo stack. The restored document is pushed into OVE via the
   * same remount boundary as restoreHistoryEntry, so the engine always renders
   * canonical state and its internal VE_UNDO stack never diverges.
   */
  const undoDocument = useCallback((): SequenceDocument | null => {
    if (!doc || history.length === 0) return null;
    const entry = history[history.length - 1]!;
    // Defensive guard: the timeline's last entry must correspond to the live
    // document. History restored from a persisted project could otherwise be
    // stale (unsaved edits lost with the previous session), and popping it
    // would jump to an arbitrary `before`. Refuse instead of guessing.
    if (fingerprintDocument(doc) !== entry.afterHash) {
      // A9: refuse visibly instead of silently returning null.
      setStatusRaw(tr("无法撤销：历史记录与当前序列对不上"));
      setStatusTypeRaw("error");
      return null;
    }
    const target = copyHistoryDocument(entry.before);
    setHistory((current) => current.slice(0, -1));
    setRedoStack((current) => [...current, entry].slice(-MAX_DOCUMENT_HISTORY));
    setDocRaw(target);
    setIsDirty(true);
    setRemountKey((key) => key + 1);
    pendingPatchRef.current = null;
    setPendingPatch(null);
    pendingPreviewRef.current = null;
    setPendingPreview(null);
    setRevertDocument(null);
    setSelection(null);
    setStatusRaw(tr("已撤销「{0}」", displayHistoryLabel(entry.label)));
    setStatusTypeRaw("success");
    return target;
  }, [doc, history]);

  /**
   * A-STATE-001: canonical redo. Pops the last undone operation off the redo
   * stack, re-appends it to the timeline (so the History panel stays linear),
   * and restores its `after` document.
   */
  const redoDocument = useCallback((): SequenceDocument | null => {
    if (!doc || redoStack.length === 0) return null;
    const entry = redoStack[redoStack.length - 1]!;
    const target = copyHistoryDocument(entry.after);
    setRedoStack((current) => current.slice(0, -1));
    setHistory((current) => appendDocumentHistory(current, entry));
    setDocRaw(target);
    setIsDirty(true);
    setRemountKey((key) => key + 1);
    pendingPatchRef.current = null;
    setPendingPatch(null);
    pendingPreviewRef.current = null;
    setPendingPreview(null);
    setRevertDocument(null);
    setSelection(null);
    setStatusRaw(tr("已重做「{0}」", displayHistoryLabel(entry.label)));
    setStatusTypeRaw("success");
    return target;
  }, [doc, redoStack]);

  const clearHistory = useCallback(() => {
    setHistory([]);
    setRedoStack([]);
    setStatusRaw(tr("已清空历史记录"));
    setStatusTypeRaw("success");
  }, []);

  const replaceHistory = useCallback((entries: DocumentHistoryEntry[]) => {
    setHistory(entries.map((entry) => ({
      ...entry,
      before: copyHistoryDocument(entry.before),
      after: copyHistoryDocument(entry.after),
    })));
    // A restored project timeline replaces the session's redo history; a
    // leftover redoStack could otherwise restore a document from another
    // project (project switch via replaceHistory may not call setDoc).
    setRedoStack([]);
  }, []);

  const loadPatchPreview = useCallback(
    (patch: unknown, reportErrors?: (errors: readonly string[]) => void, editorDocument?: SequenceDocument): boolean => {
      const workspaceDocument = docRef.current;
      const baseDocument = editorDocument ?? workspaceDocument;
      if (!workspaceDocument || !baseDocument) {
        reportErrors?.([tr("编辑器没有当前文档，请先打开序列并关联。")]);
        return false;
      }
      const parsed = parseAndValidatePatch(patch, baseDocument);
      if (!parsed.ok) {
        reportErrors?.(parsed.errors);
        pendingEditorDocumentRef.current = null;
        pendingWorkspaceHashRef.current = null;
        pendingPatchRef.current = null;
        setPendingPatch(null);
        pendingPreviewRef.current = makeErrorPreview(baseDocument, parsed.errors);
        setPendingPreview(pendingPreviewRef.current);
        return false;
      }
      const preview = buildPreview(parsed.patch, baseDocument, parsed.result);
      pendingEditorDocumentRef.current = editorDocument ? copyHistoryDocument(editorDocument) : null;
      pendingWorkspaceHashRef.current = fingerprintDocument(workspaceDocument);
      pendingPatchRef.current = parsed.patch;
      setPendingPatch(parsed.patch);
      pendingPreviewRef.current = preview;
      setPendingPreview(preview);
      reportErrors?.(parsed.result.ok ? [] : parsed.result.errors);
      return parsed.result.ok;
    },
    [],
  );

  const applyPendingPatch = useCallback((): SequenceDocument | null => {
    // A live preview carries the editor's revision/instance ownership. Only the
    // original bridge may apply it; a workspace fallback could overwrite edits.
    if (pendingEditorDocumentRef.current !== null) return null;
    const currentDoc = docRef.current;
    const patch = pendingPatchRef.current;
    const preview = pendingPreviewRef.current;
    if (!currentDoc || !patch || !preview) return null;

    // Re-check hash to prevent stale application
    const currentHashNow = fingerprintDocument(currentDoc);
    if (preview.baseHash !== currentHashNow) {
      pendingPatchRef.current = null;
      setPendingPatch(null);
      pendingPreviewRef.current = null;
      setPendingPreview(null);
      setStatusRaw(tr("预览已失效（文档已变化），补丁未应用"));
      setStatusTypeRaw("error");
      return null;
    }

    const parsed = parseAndValidatePatch(patch, currentDoc);
    if (!parsed.ok || !parsed.result.ok) {
      const message = !parsed.ok
        ? parsed.errors[0]
        : parsed.result.ok
          ? tr("补丁无效")
          : parsed.result.errors[0];
      setStatusRaw(message ?? tr("补丁无效"));
      setStatusTypeRaw("error");
      return null;
    }

    const rebuiltPreview = buildPreview(parsed.patch, currentDoc, parsed.result);
    if (
      preview.proposedHash !== rebuiltPreview.proposedHash ||
      !rebuiltPreview.proposedDocument
    ) {
      setStatusRaw(tr("预览与补丁对不上，请重新生成预览"));
      setStatusTypeRaw("error");
      return null;
    }

    try {
      return commitAgentDocument(rebuiltPreview.proposedDocument, {
        patch: parsed.patch,
        preview: rebuiltPreview,
        currentDocument: currentDoc,
      });
    } catch (error) {
      setStatusRaw(error instanceof Error ? error.message : String(error));
      setStatusTypeRaw("error");
      return null;
    }
  }, [commitAgentDocument]);

  const setAgentApplyFailure = useCallback(
    (errors: readonly string[], clearPreview = false) => {
      if (clearPreview) {
        pendingPatchRef.current = null;
        setPendingPatch(null);
        pendingPreviewRef.current = null;
        setPendingPreview(null);
      }
      setStatusRaw(errors[0] ?? tr("应用补丁失败"));
      setStatusTypeRaw("error");
    },
    [],
  );

  const rejectPendingPatch = useCallback(() => {
    pendingPatchRef.current = null;
    setPendingPatch(null);
    pendingPreviewRef.current = null;
    setPendingPreview(null);
    setStatusRaw(tr("补丁已取消"));
    setStatusTypeRaw("success");
  }, []);

  const revertLastAgentChange = useCallback((): SequenceDocument | null => {
    if (!revertDocument || !doc) return null;
    const entry = createDocumentHistoryEntry(
      doc,
      revertDocument,
      "撤销补丁的改动",
      "history",
    );
    setHistory((current) => appendDocumentHistory(current, entry));
    setDocRaw(revertDocument);
    setIsDirty(true);
    setRemountKey((k) => k + 1);
    setRedoStack([]);
    setRevertDocument(null);
    pendingPatchRef.current = null;
    setPendingPatch(null);
    pendingPreviewRef.current = null;
    setPendingPreview(null);
    setSelection(null);
    setStatusRaw(tr("已撤销补丁的改动"));
    setStatusTypeRaw("success");
    return revertDocument;
  }, [doc, revertDocument]);

  return {
    doc,
    isRestoring: !durableHydrated,
    filePath,
    basename,
    isDirty,
    remountKey,
    status,
    statusType,
    saveError,
    currentHash,
    pendingPatch,
    pendingPreview,
    revertDocument,
    selection,
    history,
    redoStack,
    setDoc,
    setFilePath,
    setIsDirty,
    setStatus,
    remountOve,
    onOveCommit,
    onOveError,
    onFileOpen,
    onSelectionChange,
    commitDocument,
    commitAgentDocument,
    restoreHistoryEntry,
    undoDocument,
    redoDocument,
    clearHistory,
    replaceHistory,
    loadPatchPreview,
    applyPendingPatch,
    setAgentApplyFailure,
    rejectPendingPatch,
    revertLastAgentChange,
  };
}
