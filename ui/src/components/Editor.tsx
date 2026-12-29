import { tr } from "../i18n/messages";
import { Suspense, useEffect, useMemo, useCallback, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { ClipboardPaste, Dna, FileUp, FolderOpen } from "lucide-react";
import { parseGenBank } from "../editor/parser";
import { getExportLosses } from "../editor/exportLosses";
import { toOveData } from "../editor/adapter";
import {
  parseSequenceFile,
  exportSequenceFile,
  getFormatFromExtension,
} from "../editor/fileFormats";
import {
  chooseSequenceFile,
  readSequenceFile,
  chooseSavePath,
  writeSequenceFile,
} from "../services/sequenceFiles";
import type { SequenceDocument, SequenceSelection } from "../types";
import OveEditorHost from "./OveEditorHost";
import DocumentToolbar from "./DocumentToolbar";
import { SequenceToolsMenu } from "./SequenceToolsMenu";
import { SaveAsDialog, type SaveAsSelection } from "./SaveAsDialog";
import { OpenFileDialog } from "./OpenFileDialog";
import { isMod } from "./documentShortcuts";
import { fromOveSelection } from "../editor/selection";
import type { OveApplyContext, OveCommandBridge } from "../editor/oveCommandBridge";
import type { ValidationMarker } from "../agent/validationMarkers";
import type { PatchDiffMarker } from "../agent/patchDiffMarkers";
import type { Ab1TraceData } from "../editor/ab1Parser";

import { isMcpAppRuntime } from "../platform/runtime";
import { getMcpAppState, mcpSaveCurrentDocument } from "../platform/mcpAppBridge";
import puc19Raw from "../../../examples/pUC19_demo.gb?raw";

export interface EditorProps {
  viewToolbarTarget?: HTMLElement | null;
  doc: SequenceDocument | null;
  /** Delay the bundled example until both durable stores finish recovery. */
  isRestoring?: boolean;
  filePath: string | null;
  basename: string | null;
  isDirty: boolean;
  remountKey: number;
  status: string | null;
  statusType: "success" | "error" | null;
  setDoc: (doc: SequenceDocument) => void;
  setFilePath: (path: string | null) => void;
  setIsDirty: (dirty: boolean) => void;
  setStatus: (msg: string | null, type: "success" | "error" | null) => void;
  onOveCommit: (saved: SequenceDocument) => void;
  onOveError: (errors: readonly string[]) => void;
  onFileOpen: (doc: SequenceDocument, path: string) => void;
  selection?: SequenceSelection | null;
  onSelectionChange?: (selection: SequenceSelection | null) => void;
  onNew?: () => void;
  onImport?: (doc: SequenceDocument) => void;
  onImportMulti?: (docs: SequenceDocument[]) => void;
  onCommitDocument?: (
    doc: SequenceDocument,
    label: string,
    source: "annotation" | "manual",
  ) => void;
  onAgentCommit?: (doc: SequenceDocument, context: OveApplyContext) => void | Promise<void>;
  onCreateDerivedDocument?: (doc: SequenceDocument) => void;
  /** A-STATE-001: canonical undo/redo (Cmd/Ctrl+Z and toolbar buttons). */
  onUndo?: () => SequenceDocument | null;
  onRedo?: () => SequenceDocument | null;
  canUndo?: boolean;
  canRedo?: boolean;
  commandBridgeRef?: MutableRefObject<OveCommandBridge | null>;
  /** C11: the canonical document revision the bridge reports to an agent. */
  getDocumentRevision?: (state: Record<string, unknown>, document: SequenceDocument) => string | number | null | undefined;
  validationMarkers?: ValidationMarker[];
  patchDiffMarkers?: PatchDiffMarker[];
  /** Timeline-playback reveal progress for the Proposed diff track. */
  patchDiffRevealCount?: number;
  /** Open a sidebar panel (features list / history) from the footer. */
  onOpenPanel?: (section: "annotations" | "inspector" | "history") => void;
}

function Editor({
  viewToolbarTarget,
  doc,
  isRestoring = false,
  filePath,
  basename,
  remountKey,
  status,
  statusType,
  setDoc,
  setFilePath,
  setIsDirty,
  setStatus,
  onOveCommit,
  onOveError,
  onFileOpen,
  selection,
  onSelectionChange,
  onNew,
  onImport,
  onImportMulti,
  onCommitDocument,
  onAgentCommit,
  onCreateDerivedDocument,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  commandBridgeRef,
  getDocumentRevision,
  validationMarkers = [],
  patchDiffMarkers = [],
  patchDiffRevealCount,
  onOpenPanel,
}: EditorProps) {
  // WorkBuddy creates its sandbox while the panel still has zero width.
  // Reflex caches that first size. Mount once there is room, then keep the
  // editor mounted across panel switches to preserve undo and selection.
  const editorFrame = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(() => !isMcpAppRuntime() || typeof ResizeObserver === "undefined");
  const hasSequence = Boolean(doc?.sequence);
  useEffect(() => {
    const frame = editorFrame.current;
    if (measured || !frame || !hasSequence) return;
    const observer = new ResizeObserver(() => {
      if (frame.clientWidth > 0 && frame.clientHeight > 0) {
        observer.disconnect();
        setMeasured(true);
      }
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [hasSequence, measured]);

  const [showPaste, setShowPaste] = useState(false);
  const [pasteName, setPasteName] = useState("New sequence");
  const [pasteSequence, setPasteSequence] = useState("");
  const [pasteCircular, setPasteCircular] = useState(false);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [toolbarPortalTarget, setToolbarPortalTarget] = useState<HTMLElement | null>(null);
  // One-shot request forwarded to the OVE host to open the engine AlignmentView
  // with a Sanger trace read (from the verify dialog).
  const [traceAlignmentRequest, setTraceAlignmentRequest] = useState<{
    nonce: number;
    name: string;
    sequence: string;
    chromatogramData?: Ab1TraceData;
  } | null>(null);
  const traceRequestNonceRef = useRef(0);

  useEffect(() => {
    setToolbarPortalTarget(document.getElementById("document-toolbar-slot"));
  }, []);
  // Load bundled pUC19 fixture on mount (skipped in MCP App mode where the server owns initial document).
  useEffect(() => {
    if (doc || isRestoring || isMcpAppRuntime()) return;
    try {
      const parsed = parseGenBank(puc19Raw);
      setDoc(parsed);
    } catch {
      setStatus(tr("解析内置 GenBank 文件失败"), "error");
    }
  }, [doc, isRestoring, setDoc, setStatus]);

  const oveData = useMemo(() => {
    if (!doc) return null;
    return toOveData(doc);
  }, [doc]);

  const handleOveSelectionChange = useCallback(
    (selectionLayer: unknown) => {
      if (!onSelectionChange || !doc) return;
      const sel = fromOveSelection(selectionLayer, doc);
      onSelectionChange(sel);
    },
    [doc, onSelectionChange],
  );

  // Dismiss success status after 5 seconds.
  useEffect(() => {
    if (statusType !== "success" || !status) return;
    const id = setTimeout(() => setStatus(null, null), 5000);
    return () => clearTimeout(id);
  }, [status, statusType, setStatus]);

  const [showOpenFileDialog, setShowOpenFileDialog] = useState(false);

  // --- Browser upload open handler ---
  const handleBrowserOpen = useCallback(async () => {
    try {
      // 打开文件会新开一个标签，当前标签里未保存的改动原样保留，所以这里不再询问。
      const path = await chooseSequenceFile();
      if (!path) return;
      const contents = await readSequenceFile(path);
      const notices: string[] = [];
      const parsed = await parseSequenceFile(contents, path, (messages) => notices.push(...messages));
      onFileOpen(parsed, path);
      if (notices.length > 0) setStatus(notices.join("；"), "success");
      if (getFormatFromExtension(path) === "snapgene") {
        setStatus(
          tr("SnapGene 文件已导入。可将修改保存为 GenBank、FASTA 或 SnapGene (.dna)。"),
          "success",
        );
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : tr("打开文件失败");
      setStatus(msg, "error");
    }
  }, [onFileOpen, setStatus]);

  // --- Open handler ---
  const handleOpen = useCallback(async () => {
    if (isMcpAppRuntime()) {
      setShowOpenFileDialog(true);
      return;
    }
    await handleBrowserOpen();
  }, [handleBrowserOpen]);

  // --- Save As handler ---
  // A-FILE-001: an in-app dialog picks the format first (the browser build
  // has no native save dialog, so previously every export silently became
  // GenBank and .dna/.fa imports could not round-trip). The dialog also
  // warns which fields the chosen format drops before writing.
  const [saveAsTarget, setSaveAsTarget] = useState<{
    doc: SequenceDocument;
    defaultName: string;
    sourcePath: string | null;
    currentPath?: string;
  } | null>(null);

  const handleSaveAs = useCallback(async () => {
    if (!doc) return;
    // Read-only source formats (SnapGene .dna, ABI .ab1) can't be
    // round-tripped; always offer an export instead.
    const sourceFormat = filePath ? getFormatFromExtension(filePath) : null;
    const nonExportableSource =
      sourceFormat === "snapgene" || sourceFormat === "ab1";
    let defaultName = filePath && !nonExportableSource
      ? basename ?? `${doc.name}.gb`
      : `${doc.name}.gb`;
    if (filePath && isMcpAppRuntime() && sourceFormat === "genbank") {
      defaultName = `${defaultName.replace(/\.[^.]+$/, "")}-copy.gb`;
    }
    setSaveAsTarget({
      doc,
      defaultName,
      sourcePath: filePath,
      currentPath: nonExportableSource ? undefined : filePath ?? undefined,
    });
  }, [doc, filePath, basename]);

  const commitSaveAs = useCallback(
    async (selection: SaveAsSelection) => {
      const target = saveAsTarget;
      if (!target) return;
      try {
        if (isMcpAppRuntime() && (selection.format === "genbank" || selection.format === "fasta")) {
          if (target.doc !== doc || target.sourcePath !== filePath) {
            setSaveAsTarget(null);
            throw new Error(tr("文档已变更，请核对后再另存为"));
          }
          const roots = getMcpAppState().trustedRoots;
          const baseDir = roots.find((r) => !r.includes("/.gemini/")) ?? roots[0] ?? "";
          const rawName = selection.filename.trim();
          const targetPath = rawName.startsWith("/") || !baseDir ? rawName : `${baseDir.replace(/\/$/, "")}/${rawName}`;
          setSaveAsTarget(null);
          const res = await mcpSaveCurrentDocument({
            path: targetPath,
            fmt: selection.format,
            allowLossy: getExportLosses(target.doc, selection.format).length > 0,
            overwrite: false,
          });
          setFilePath(res.path);
          setIsDirty(false);
          setStatus(tr("已保存到 {0}", res.path), "success");
          return;
        }
        const savePath = await chooseSavePath(
          selection.filename,
          target.currentPath,
        );
        // Keep the in-app dialog mounted until a real path is chosen:
        // canceling the native dialog (null) returns to the format picker
        // instead of losing the selection.
        if (!savePath) return;
        setSaveAsTarget(null);
        const content = exportSequenceFile(target.doc, savePath);
        await writeSequenceFile(savePath, content);
        setFilePath(savePath);
        setIsDirty(false);
        setStatus(tr("已保存"), "success");
      } catch (e) {
        const msg = e instanceof Error ? e.message : tr("保存文件失败");
        setStatus(msg, "error");
      }
    },
    [saveAsTarget, doc, filePath, setFilePath, setIsDirty, setStatus],
  );

  // --- Save handler ---
  const handleSave = useCallback(async () => {
    if (!doc) return;
    if (!filePath) {
      return handleSaveAs();
    }
    const format = getFormatFromExtension(filePath);
    if (!format || format === "snapgene" || format === "ab1" ||
        (format === "fasta" && getExportLosses(doc, format).length > 0)) {
      return handleSaveAs();
    }
    try {
      if (isMcpAppRuntime() && (format === "genbank" || format === "fasta")) {
        const res = await mcpSaveCurrentDocument({
          path: filePath,
          fmt: format,
          allowLossy: false,
          overwrite: false,
        });
        setFilePath(res.path);
        setIsDirty(false);
        setStatus(tr("已保存到 {0}", res.path), "success");
        return;
      }
      const content = exportSequenceFile(doc, filePath);
      await writeSequenceFile(filePath, content);
      setIsDirty(false);
      setStatus(tr("已保存"), "success");
    } catch (e) {
      const msg = e instanceof Error ? e.message : tr("保存文件失败");
      setStatus(msg, "error");
    }
  }, [doc, filePath, handleSaveAs, setFilePath, setIsDirty, setStatus]);

  // --- New sequence handler ---
  const handleNew = useCallback(() => {
    if (onNew) {
      onNew();
    }
  }, [onNew]);

  // --- Import handler (single or multi-record FASTA) ---
  const handleImport = useCallback(async () => {
    if (!onImport && !onImportMulti) return;
    try {
      const path = await chooseSequenceFile();
      if (!path) return;
      const contents = await readSequenceFile(path);

      // Detect multi-record FASTA
      const isMultiFasta =
        typeof contents === "string" &&
        contents.includes(">") &&
        (contents.match(/^>/gm) || []).length > 1;
      if (isMultiFasta && onImportMulti) {
        const { parseMultiFasta } = await import("../editor/parser");
        const docs = parseMultiFasta(contents);
        onImportMulti(docs);
      } else if (onImport) {
        const notices: string[] = [];
        const parsed = await parseSequenceFile(contents, path, (messages) => notices.push(...messages));
        onImport(parsed);
        if (notices.length > 0) setStatus(notices.join("；"), "success");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : tr("导入文件失败");
      setStatus(msg, "error");
    }
  }, [onImport, onImportMulti, setStatus]);

  const handleUseDemo = useCallback(() => {
    try {
      const parsed = parseGenBank(puc19Raw);
      setDoc(parsed);
      setFilePath(null);
      setIsDirty(false);
      setStatus(tr("已加载 pUC19 示例"), "success");
    } catch {
      setStatus(tr("解析内置 GenBank 文件失败"), "error");
    }
  }, [setDoc, setFilePath, setIsDirty, setStatus]);

  const handlePasteSequence = useCallback(() => {
    const normalized = pasteSequence.replace(/[\s0-9]/g, "").toUpperCase();
    if (!normalized) {
      setPasteError(tr("请粘贴 DNA 或 RNA 序列以继续。"));
      return;
    }
    if (!/^[ACGTUNRYSWKMBDHV.-]+$/.test(normalized)) {
      setPasteError(tr("序列包含不支持的字符。"));
      return;
    }
    setDoc({
      name: pasteName.trim() || "Pasted sequence",
      sequence: normalized.replace(/[.-]/g, ""),
      circular: pasteCircular,
      features: [],
    });
    setFilePath(null);
    setIsDirty(true);
      setStatus(tr("序列已添加"), "success");
    setShowPaste(false);
    setPasteSequence("");
    setPasteError(null);
  }, [pasteCircular, pasteName, pasteSequence, setDoc, setFilePath, setIsDirty, setStatus]);

  // --- Keyboard shortcuts ---
  const handleOpenRef = useRef(handleOpen);
  handleOpenRef.current = handleOpen;
  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;
  const handleSaveAsRef = useRef(handleSaveAs);
  handleSaveAsRef.current = handleSaveAs;

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!isMod(navigator.platform ?? "", e)) return;

      // Don't hijack Cmd/Ctrl+S/O while the user is typing in a text field or
      // contenteditable OUTSIDE the OVE editor (paste dialog, feature dialog,
      // sidebar search, …). OVE itself may capture base typing through a hidden
      // input inside its mount node, so editable elements inside the OVE host
      // must still let the shortcuts through. Checking document.activeElement
      // covers portal dialogs whose event target is an ancestor of the input.
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.tagName === "SELECT" ||
          active.isContentEditable) &&
        !active.closest(".ove-editor-host, .ove-mount-node")
      ) {
        return;
      }

      if (e.key === "o" || e.key === "O") {
        e.preventDefault();
        handleOpenRef.current();
      } else if ((e.key === "s" || e.key === "S") && e.shiftKey) {
        e.preventDefault();
        handleSaveAsRef.current();
      } else if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        handleSaveRef.current();
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // --- Render ---
  if (!doc || !oveData) {
    return (
      <div className="editor">
        <div className="editor-empty">
          <p>{tr("正在加载序列…")}</p>
        </div>
      </div>
    );
  }

  const toolbar = (
    <DocumentToolbar
      sequenceLength={doc.sequence.length}
      circular={doc.circular}
      featureCount={doc.features.length}
      status={status}
      statusType={statusType}
      onNew={handleNew}
      onOpen={handleOpen}
      onImport={onImport ? handleImport : undefined}
      onSave={handleSave}
      onSaveAs={handleSaveAs}
      onUndo={onUndo}
      onRedo={onRedo}
      canUndo={canUndo}
      canRedo={canRedo}
      tools={onCommitDocument && onCreateDerivedDocument ? (
        <SequenceToolsMenu
          doc={doc}
          selection={selection ?? null}
          onCommitDocument={onCommitDocument}
          onCreateDocument={onCreateDerivedDocument}
          onStatus={(message, type) => setStatus(message, type)}
          onOpenTraceAlignment={(request) => {
            traceRequestNonceRef.current += 1;
            setTraceAlignmentRequest({ nonce: traceRequestNonceRef.current, ...request });
          }}
        />
      ) : undefined}
    />
  );
  const toolbarMount = toolbarPortalTarget
    ? createPortal(toolbar, toolbarPortalTarget)
    : toolbar;

  if (doc.sequence.length === 0) {
    return (
      <div className="editor">
        {toolbarMount}
        <section className="editor-start" aria-labelledby="editor-start-title">
          <div className="editor-start__intro">
            <span className="editor-start__icon" aria-hidden="true"><Dna /></span>
            <span className="editor-start__kicker" aria-hidden="true">GENECODE</span>
            <h1 id="editor-start-title">{tr("添加序列开始编辑")}</h1>
            <p>{tr("打开现有文件、粘贴序列，或加载 pUC19 示例。")}</p>
          </div>
          <div className="editor-start__actions">
            <button type="button" className="editor-start__action editor-start__action--primary" onClick={handleOpen}>
              <span className="editor-start__glyph" aria-hidden="true"><FolderOpen /></span>
              <span><strong>{tr("打开序列文件")}</strong><small>GenBank、FASTA、SnapGene</small></span>
            </button>
            <button type="button" className="editor-start__action" onClick={() => setShowPaste(true)}>
              <span className="editor-start__glyph" aria-hidden="true"><ClipboardPaste /></span>
              <span><strong>{tr("粘贴序列")}</strong><small>{tr("DNA 或 RNA 文本")}</small></span>
            </button>
            {onImport && (
              <button type="button" className="editor-start__action" onClick={handleImport}>
                <span className="editor-start__glyph" aria-hidden="true"><FileUp /></span>
                <span><strong>{tr("导入记录")}</strong><small>{tr("一个或多个 FASTA 条目")}</small></span>
              </button>
            )}
            <button type="button" className="editor-start__action" onClick={handleUseDemo}>
              <span className="editor-start__glyph" aria-hidden="true"><Dna /></span>
              <span><strong>{tr("使用 pUC19 示例")}</strong><small>{tr("2,686 bp 环状载体")}</small></span>
            </button>
          </div>

          {showPaste && createPortal(
            <div className="paste-sequence-overlay" onMouseDown={() => setShowPaste(false)}>
              <div
                className="paste-sequence"
                role="dialog"
                aria-modal="true"
                aria-labelledby="paste-sequence-title"
                onMouseDown={(event) => event.stopPropagation()}
              >
                <div className="paste-sequence__header">
                  <h2 id="paste-sequence-title">{tr("粘贴序列")}</h2>
                  <button type="button" onClick={() => setShowPaste(false)} aria-label={tr("关闭粘贴序列对话框")}>×</button>
                </div>
                <label>
                  <span>{tr("名称")}</span>
                  <input value={pasteName} onChange={(event) => setPasteName(event.target.value)} />
                </label>
                <label>
                  <span>{tr("序列")}</span>
                  <textarea
                    value={pasteSequence}
                    onChange={(event) => {
                      setPasteSequence(event.target.value);
                      setPasteError(null);
                    }}
                    placeholder={tr("粘贴 DNA 或 RNA 碱基")}
                    autoFocus
                  />
                </label>
                <label className="paste-sequence__check">
                  <input type="checkbox" checked={pasteCircular} onChange={(event) => setPasteCircular(event.target.checked)} />
                  <span>{tr("环状分子")}</span>
                </label>
                {pasteError && <p className="paste-sequence__error">{pasteError}</p>}
                <div className="paste-sequence__actions">
                  <button type="button" className="editor-start__secondary" onClick={() => setShowPaste(false)}>{tr("取消")}</button>
                  <button type="button" className="editor-start__primary" onClick={handlePasteSequence}>{tr("添加序列")}</button>
                </div>
              </div>
            </div>,
            document.body,
          )}
          {showOpenFileDialog && (
            <OpenFileDialog
              onClose={() => setShowOpenFileDialog(false)}
              onOpened={(openedPath) => setStatus(tr("已打开 {0}", openedPath), "success")}
              onFallbackUpload={() => void handleBrowserOpen()}
            />
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="editor" ref={editorFrame}>
      <h1 className="sr-only">{doc.name} {tr("— 序列编辑器")}</h1>
      {toolbarMount}
      <Suspense fallback={
        <div className="editor-empty">
          <p>{tr("正在加载序列编辑器…")}</p>
        </div>
      }>
        {measured && viewToolbarTarget !== null && <OveEditorHost
          viewToolbarTarget={viewToolbarTarget}
          key={remountKey}
          doc={doc}
          oveData={oveData}
          onSaved={onOveCommit}
          onSaveError={onOveError}
          onAgentCommit={onAgentCommit}
          selection={selection}
          onSelectionChange={handleOveSelectionChange}
          onCreateDerivedDocument={onCreateDerivedDocument}
          commandBridgeRef={commandBridgeRef}
          {...(getDocumentRevision ? { getDocumentRevision } : {})}
          validationMarkers={validationMarkers}
          patchDiffMarkers={patchDiffMarkers}
          patchDiffRevealCount={patchDiffRevealCount}
          traceAlignmentRequest={traceAlignmentRequest}
          onOpenPanel={onOpenPanel}
          onUndo={() => {
            onUndo?.();
          }}
          onRedo={() => {
            onRedo?.();
          }}
        />}
      </Suspense>
      {saveAsTarget && (
        <SaveAsDialog
          doc={saveAsTarget.doc}
          defaultName={saveAsTarget.defaultName}
          onConfirm={(selection) => {
            void commitSaveAs(selection);
          }}
          onCancel={() => setSaveAsTarget(null)}
        />
      )}
      {showOpenFileDialog && (
        <OpenFileDialog
          onClose={() => setShowOpenFileDialog(false)}
          onOpened={(openedPath) => setStatus(tr("已打开 {0}", openedPath), "success")}
          onFallbackUpload={() => void handleBrowserOpen()}
        />
      )}
    </div>
  );
}

export default Editor;
