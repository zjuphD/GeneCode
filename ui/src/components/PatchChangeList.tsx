/**
 * Per-change list for the proposed-patch bar (GeneCode 2026-10-22).
 *
 * Lists each operation of the pending preview: where it is (1-based, end inclusive, the same
 * wording as the diff tooltip), what it does, its reason, and the before/after sequence. Long
 * sequences are cut and their length is written out. More than six changes fold behind a button.
 */
import { useState } from "react";
import type { PreviewOperationRow } from "../agent/patchTypes";

export const CHANGE_LIST_COLLAPSED_COUNT = 6;
export const CHANGE_SEQUENCE_SHOWN = 60;

const KIND_LABEL: Record<string, string> = {
  insert: "插入",
  delete: "删除",
  replace: "替换",
  add_feature: "加注释",
  remove_feature: "删注释",
};

export interface ChangeSequenceView {
  label: string;
  shown: string;
  full: string;
  length: number;
  truncated: boolean;
}

export interface PatchChangeView {
  id: string;
  kind: string;
  label: string;
  where: string;
  delta: string;
  reason: string;
  before: ChangeSequenceView | null;
  after: ChangeSequenceView | null;
}

function whereOf(row: PreviewOperationRow): string {
  if (row.kind === "insert") {
    return typeof row.position === "number" ? `位置 ${row.position + 1}` : "位置未知";
  }
  if (typeof row.start !== "number" || typeof row.end !== "number") return "位置未知";
  if (row.start === row.end) return `位置 ${row.start + 1}`;
  return `${row.start + 1}–${row.end}`;
}

function deltaOf(row: PreviewOperationRow): string {
  if (typeof row.lengthDelta !== "number" || row.lengthDelta === 0) return "";
  return `${row.lengthDelta > 0 ? "+" : ""}${row.lengthDelta} bp`;
}

function sequenceView(label: string, sequence: string | undefined): ChangeSequenceView | null {
  if (typeof sequence !== "string" || sequence.length === 0) return null;
  const truncated = sequence.length > CHANGE_SEQUENCE_SHOWN;
  return {
    label,
    shown: truncated ? `${sequence.slice(0, CHANGE_SEQUENCE_SHOWN)}…` : sequence,
    full: sequence,
    length: sequence.length,
    truncated,
  };
}

/** Pure mapping from one preview row to the text the bar shows. */
export function describePatchChange(row: PreviewOperationRow): PatchChangeView {
  const kind = String(row.kind);
  const base = KIND_LABEL[kind] ?? kind;
  const feature = typeof row.featureName === "string" && row.featureName !== "" ? `「${row.featureName}」` : "";
  return {
    id: String(row.operationId),
    kind,
    label: `${base}${feature}`,
    where: whereOf(row),
    delta: deltaOf(row),
    reason: typeof row.reason === "string" ? row.reason : "",
    before: sequenceView(kind === "delete" ? "删除" : "替换前", row.beforeSequence),
    after: sequenceView(kind === "insert" ? "插入" : "替换后", row.afterSequence),
  };
}

function SequenceLine({ view, role }: { view: ChangeSequenceView; role: "before" | "after" }) {
  return (
    <div className={`patch-change-list__seq patch-change-list__seq--${role}`}>
      <span className="patch-change-list__seq-label">{view.label}</span>
      <code className="patch-change-list__seq-text" title={view.full}>{view.shown}</code>
      {view.truncated && <span className="patch-change-list__len">（共 {view.length} bp）</span>}
    </div>
  );
}

export function PatchChangeList({ operations }: { operations: readonly PreviewOperationRow[] }) {
  const [expanded, setExpanded] = useState(false);
  if (operations.length === 0) return null;
  const views = operations.map(describePatchChange);
  const hidden = views.length - CHANGE_LIST_COLLAPSED_COUNT;
  const visible = expanded || hidden <= 0 ? views : views.slice(0, CHANGE_LIST_COLLAPSED_COUNT);
  return (
    <div className="patch-change-list" aria-label="改动明细">
      <ol className="patch-change-list__rows">
        {visible.map((view, index) => (
          <li key={`${index}-${view.id}`} className={`patch-change-list__row patch-change-list__row--${view.kind}`}>
            <span className="patch-change-list__kind">{view.label}</span>
            <span className="patch-change-list__where">
              {view.where}
              {view.delta !== "" && ` · ${view.delta}`}
            </span>
            {view.reason !== "" && <span className="patch-change-list__reason">{view.reason}</span>}
            {view.before !== null && <SequenceLine view={view.before} role="before" />}
            {view.after !== null && <SequenceLine view={view.after} role="after" />}
          </li>
        ))}
      </ol>
      {hidden > 0 && (
        <button type="button" className="patch-change-list__more" onClick={() => setExpanded((value) => !value)}>
          {expanded ? "收起" : `还有 ${hidden} 处，展开`}
        </button>
      )}
    </div>
  );
}
