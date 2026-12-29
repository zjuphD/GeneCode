/**
 * Per-change list for the proposed-patch bar (GeneCode 2026-10-22).
 *
 * Lists each operation of the pending preview: where it is (1-based, end inclusive, the same
 * wording as the diff tooltip), what it does, its reason, and the before/after sequence. Long
 * sequences are cut and their length is written out. More than six changes fold behind a button.
 */
import { tr } from "../i18n/messages";
import type { PreviewOperationRow } from "../agent/patchTypes";

export const CHANGE_LIST_COLLAPSED_COUNT = 6;
export const CHANGE_SEQUENCE_SHOWN = 60;

const KIND_LABEL: Record<string, string> = {
  get insert() { return tr("插入"); },
  get delete() { return tr("删除"); },
  get replace() { return tr("替换"); },
  get add_feature() { return tr("加注释"); },
  get remove_feature() { return tr("删注释"); },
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
    return typeof row.position === "number" ? tr("位置 {0}", row.position + 1) : tr("位置未知");
  }
  if (typeof row.start !== "number" || typeof row.end !== "number") return tr("位置未知");
  if (row.start === row.end) return tr("位置 {0}", row.start + 1);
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
    before: sequenceView(kind === "delete" ? tr("删除") : tr("替换前"), row.beforeSequence),
    after: sequenceView(kind === "insert" ? tr("插入") : tr("替换后"), row.afterSequence),
  };
}
