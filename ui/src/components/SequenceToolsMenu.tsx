import { tr } from "../i18n/messages";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Activity, ChevronDown, Dna, FilePlus2, GitCompareArrows, RefreshCcw, ScanSearch, Scissors, Sparkles, Wrench } from "lucide-react";
import type { SequenceDocument, SequenceSelection } from "../types";
import {
  analyzeSequence,
  findCommonFeatureAnnotations,
  findOpenReadingFrames,
  reverseComplementDocument,
  scanRestrictionSites,
} from "../editor/sequenceAnalysis";
import { analyzeSequenceInWorker } from "../performance/sequenceWorkerClient";
import { extractSelectionDocument } from "../editor/sequenceActions";
import { SequenceVerificationDialog } from "./SequenceVerificationDialog";
import type { Ab1TraceData } from "../editor/ab1Parser";

interface SequenceToolsMenuProps {
  doc: SequenceDocument;
  selection: SequenceSelection | null;
  onCommitDocument: (doc: SequenceDocument, label: string, source: "annotation" | "manual") => void;
  onCreateDocument: (doc: SequenceDocument) => void;
  onStatus: (message: string, type: "success" | "error") => void;
  /** Opens the engine AlignmentView with a trace read against this document. */
  onOpenTraceAlignment?: (request: {
    name: string;
    sequence: string;
    chromatogramData?: Ab1TraceData;
  }) => void;
}

export function SequenceToolsMenu({
  doc,
  selection,
  onCommitDocument,
  onCreateDocument,
  onStatus,
  onOpenTraceAlignment,
}: SequenceToolsMenuProps) {
  const [open, setOpen] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties | undefined>(undefined);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const offloadAnalysis = doc.sequence.length >= 50_000;
  const localStats = useMemo(() => analyzeSequence(doc.sequence), [doc.sequence]);
  const localRestrictionSites = useMemo(
    () => offloadAnalysis ? [] : scanRestrictionSites(doc.sequence),
    [doc.sequence, offloadAnalysis],
  );
  const [backgroundAnalysis, setBackgroundAnalysis] = useState<{
    sequence: string;
    stats: ReturnType<typeof analyzeSequence>;
    restrictionSites: ReturnType<typeof scanRestrictionSites>;
    loading: boolean;
  } | null>(null);
  useEffect(() => {
    let active = true;
    if (!offloadAnalysis) {
      setBackgroundAnalysis(null);
      return () => { active = false; };
    }
    setBackgroundAnalysis({
      sequence: doc.sequence,
      stats: localStats,
      restrictionSites: [],
      loading: true,
    });
    void analyzeSequenceInWorker(doc.sequence).then((result) => {
      if (!active) return;
      setBackgroundAnalysis({
        sequence: doc.sequence,
        stats: result.stats,
        restrictionSites: result.restrictionSites,
        loading: false,
      });
    });
    return () => { active = false; };
  }, [doc.sequence, localStats, offloadAnalysis]);
  const stats = backgroundAnalysis?.sequence === doc.sequence ? backgroundAnalysis.stats : localStats;
  const restrictionSites = backgroundAnalysis?.sequence === doc.sequence
    ? backgroundAnalysis.restrictionSites
    : localRestrictionSites;
  const totalRestrictionSites = restrictionSites.reduce((sum, item) => sum + item.positions.length, 0);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) {
      setMenuStyle(undefined);
      return;
    }
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        setMenuStyle(undefined);
        return;
      }
      const menuWidth = Math.min(340, Math.max(220, window.innerWidth - 16));
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8));
      const top = Math.min(rect.bottom + 6, Math.max(8, window.innerHeight - 160));
      const maxHeight = Math.max(180, window.innerHeight - top - 12);
      setMenuStyle({
        position: "fixed",
        top: `${top}px`,
        left: `${left}px`,
        right: "auto",
        maxHeight: `${maxHeight}px`,
        zIndex: 2000,
      });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const annotateCommonFeatures = () => {
    const features = findCommonFeatureAnnotations(doc);
    if (!features.length) {
      onStatus(tr("未发现新的常见特征"), "success");
      setOpen(false);
      return;
    }
    onCommitDocument(
      { ...doc, features: [...doc.features, ...features] },
      tr("已自动注释 {0} 个常见特征", features.length),
      "annotation",
    );
    setOpen(false);
  };

  const findOrfs = () => {
    const features = findOpenReadingFrames(doc, 30);
    if (!features.length) {
      onStatus(tr("未发现长度至少 30 个氨基酸的新开放阅读框"), "success");
      setOpen(false);
      return;
    }
    onCommitDocument(
      { ...doc, features: [...doc.features, ...features] },
      tr("已添加 {0} 个预测的开放阅读框", features.length),
      "annotation",
    );
    setOpen(false);
  };

  const createFromSelection = () => {
    if (!selection) return;
    onCreateDocument(extractSelectionDocument(doc, selection));
    setOpen(false);
  };

  const createReverseComplement = () => {
    const source = selection ? extractSelectionDocument(doc, selection) : doc;
    onCreateDocument(reverseComplementDocument(source));
    setOpen(false);
  };

  const portalTarget = open && typeof document !== "undefined"
    ? triggerRef.current?.closest(".workbench") ?? null
    : null;

  const menuNode = open ? (
    <div className="sequence-tools__menu" role="menu" aria-label={tr("序列工具")} ref={menuRef} style={menuStyle}>
      <div className="sequence-tools__summary">
        <span><Dna aria-hidden="true" /> {stats.length.toLocaleString()} bp</span>
        <span>GC {stats.gcPercent.toFixed(1)}%</span>
        <span>{stats.counts.other ? tr("{0} 个模糊碱基", stats.counts.other) : tr("DNA 就绪")}</span>
      </div>

      <div className="sequence-tools__section">
        <strong>{tr("分析与注释")}</strong>
        <button type="button" role="menuitem" onClick={() => { setOpen(false); setVerificationOpen(true); }}>
          <GitCompareArrows aria-hidden="true" />
          <span><b>{tr("与测序读段比对")}</b><small>{tr("自动判断方向并报告替换或插入缺失")}</small></span>
        </button>
        <button type="button" role="menuitem" onClick={annotateCommonFeatures}>
          <Sparkles aria-hidden="true" />
          <span><b>{tr("自动注释常见特征")}</b><small>{tr("启动子、操纵子和标准引物")}</small></span>
        </button>
        <button type="button" role="menuitem" onClick={findOrfs}>
          <ScanSearch aria-hidden="true" />
          <span><b>{tr("查找开放阅读框")}</b><small>{tr("六帧阅读，至少 30 个氨基酸")}</small></span>
        </button>
      </div>

      <div className="sequence-tools__section">
        <strong>{tr("创建序列")}</strong>
        <button type="button" role="menuitem" onClick={createFromSelection} disabled={!selection}>
          <Scissors aria-hidden="true" />
          <span><b>{tr("从选区新建序列")}</b><small>{selection ? tr("已选 {0} 个碱基", selection.length.toLocaleString()) : tr("请先选中碱基")}</small></span>
        </button>
        <button type="button" role="menuitem" onClick={createReverseComplement}>
          <RefreshCcw aria-hidden="true" />
          <span><b>{tr("反向互补为新序列")}</b><small>{selection ? tr("使用当前选区") : tr("使用完整序列")}</small></span>
        </button>
      </div>

      <div className="sequence-tools__section sequence-tools__section--restriction">
        <strong><Activity aria-hidden="true" /> {tr("酶切位点摘要")}</strong>
        {restrictionSites.length ? (
          <>
            <p>{restrictionSites.length} {tr("种常见酶共")} {totalRestrictionSites} {tr("个位点")}</p>
            <div>{restrictionSites.slice(0, 8).map((site) => <span key={site.enzyme}>{site.enzyme} {site.positions.length}</span>)}</div>
          </>
        ) : <p>{backgroundAnalysis?.loading ? tr("正在后台扫描常见酶切位点…") : tr("未找到支持的常见酶切位点。")}</p>}
      </div>

      <div className="sequence-tools__footer">
        <FilePlus2 aria-hidden="true" /> {tr("新序列会添加到本地文库。")}
      </div>
    </div>
  ) : null;

  return (
    <div className="sequence-tools" ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className="doc-toolbar__btn"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
        title={tr("序列工具")}
      >
        <Wrench aria-hidden="true" />
        <span>{tr("工具")}</span>
        <ChevronDown className="sequence-tools__chevron" aria-hidden="true" />
      </button>

      {menuNode && (portalTarget ? createPortal(menuNode, portalTarget) : menuNode)}
      {verificationOpen && (
        <SequenceVerificationDialog
          doc={doc}
          onClose={() => setVerificationOpen(false)}
          onOpenAlignment={onOpenTraceAlignment}
        />
      )}
    </div>
  );
}
