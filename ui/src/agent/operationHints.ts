/**
 * operationHints — biology hint badges for patch operations.
 *
 * Rendered in the PatchPreview operation table to help users quickly judge
 * whether a proposed change is biologically reasonable before applying it:
 * - insert / replace: GC content of the affected sequence (with a warning
 *   band for extreme values).
 * - add_feature / remove_feature: the feature type, humanized.
 *
 * Pure and serializable — no React, no document access.
 */

import { tr } from "../i18n/messages";
import { gcPercent } from "../editor/sequenceActions";
import { analyzeReplaceTranslation, isAmbiguityRich } from "./translationConsequences";
import type { PreviewOperationRow } from "./patchTypes";

export type OperationHintTone = "ok" | "warn" | "info";

export interface OperationHint {
  id: string;
  tone: OperationHintTone;
  label: string;
  title: string;
}

/** GC outside this band gets a caution tone (common primer/oligo design rule). */
const GC_WARN_LOW = 30;
const GC_WARN_HIGH = 70;

const FEATURE_TYPE_LABELS: Record<string, string> = {
  CDS: "CDS",
  get gene() { return tr("基因"); },
  get promoter() { return tr("启动子"); },
  get terminator() { return tr("终止子"); },
  get rep_origin() { return tr("复制起点"); },
  get primer_bind() { return tr("引物结合"); },
  get regulatory() { return tr("调控元件"); },
  get misc_feature() { return tr("其他特征"); },
  get source() { return tr("来源"); },
  get restriction_site() { return tr("酶切位点"); },
};

export function featureTypeLabel(type: string): string {
  return FEATURE_TYPE_LABELS[type] ?? type;
}

function gcHint(
  id: string,
  sequence: string | undefined,
  tonePrefix: string,
): OperationHint | null {
  if (!sequence || sequence.length === 0) return null;
  // Guard against misleading low-GC warnings for ambiguity-rich sequences.
  if (isAmbiguityRich(sequence)) return null;
  const gc = gcPercent(sequence);
  const extreme = gc < GC_WARN_LOW || gc > GC_WARN_HIGH;
  const rounded = gc.toFixed(0);
  return {
    id,
    tone: extreme ? "warn" : "ok",
    label: `${tonePrefix} GC ${rounded}%`,
    title: extreme
      ? tr("GC 含量 {0}% 超出常用区间（{1}–{2}%），可能影响杂交/克隆效率", rounded, GC_WARN_LOW, GC_WARN_HIGH)
      : tr("GC 含量 {0}%，在常用区间（{1}–{2}%）内", rounded, GC_WARN_LOW, GC_WARN_HIGH),
  };
}

/**
 * Build biology hint badges for one preview operation row. Rows without
 * sequence detail (e.g. feature ops without a resolved type) yield no hints.
 */
export function buildOperationHints(row: PreviewOperationRow): OperationHint[] {
  const hints: OperationHint[] = [];

  switch (row.kind) {
    case "insert": {
      const hint = gcHint("insert-gc", row.afterSequence, tr("插入"));
      if (hint) hints.push(hint);
      break;
    }
    case "replace": {
      // Translation consequences (frameshift, codon changes, stop codon)
      // are the highest-signal hints for a replace and come first.
      if (row.beforeSequence && row.afterSequence) {
        const t = analyzeReplaceTranslation(row.beforeSequence, row.afterSequence);
        if (t.frameshiftRisk) {
          hints.push({
            id: "replace-frameshift",
            tone: "warn",
            label: tr("移码风险"),
            title: tr("替换长度变化 {0}{1} bp 不是 3 的倍数，替换位点之后的所有密码子都将移位", t.lengthDelta > 0 ? "+" : "", t.lengthDelta),
          });
        }
        if (t.introducedStop) {
          hints.push({
            id: "replace-stop",
            tone: "warn",
            label: tr("引入终止密码子"),
            title: tr("替换后第 {0} 个密码子 {1}({2}) → {3}(*)，将提前终止翻译", t.introducedStop.index, t.introducedStop.before, t.introducedStop.beforeAa, t.introducedStop.after),
          });
        }
        if (t.codonChanges.length > 0) {
          const first = t.codonChanges[0]!;
          const label =
            t.codonChanges.length === 1
              ? tr("密码子 {0}→{1}", first.before, first.after)
              : tr("密码子 {0} 处改变", t.codonChanges.length);
          const changes =
            t.codonChanges.length === 1
              ? tr("第 {0} 个密码子 {1}({2}) → {3}({4})", first.index, first.before, first.beforeAa, first.after, first.afterAa)
              : tr("{0} 个密码子改变：{1}", t.codonChanges.length, t.codonChanges
                  .map((c) => `${c.index}:${c.before}(${c.beforeAa})→${c.after}(${c.afterAa})`)
                  .join(" "));
          const translations =
            t.beforeTranslation || t.afterTranslation
              ? tr("；区域翻译 {0} → {1}", t.beforeTranslation || "—", t.afterTranslation || "—")
              : "";
          hints.push({
            id: "replace-codons",
            tone: "info",
            label,
            title: tr("{0}{1}；按替换区域起点对齐（假定密码子边界，长度非 3 的倍数时后续实际密码子会偏移）", changes, translations),
          });
        }
      }
      const before = gcHint("replace-before-gc", row.beforeSequence, tr("替换前"));
      if (before) hints.push(before);
      const after = gcHint("replace-after-gc", row.afterSequence, tr("替换后"));
      if (after) hints.push(after);
      break;
    }
    case "delete": {
      const hint = gcHint("delete-gc", row.beforeSequence, tr("删除"));
      if (hint) hints.push(hint);
      break;
    }
    case "add_feature":
    case "remove_feature": {
      if (!row.featureType) break;
      const label = featureTypeLabel(row.featureType);
      hints.push({
        id: `${row.kind}-type`,
        tone: "info",
        label: `${row.kind === "add_feature" ? tr("新增") : tr("移除")} · ${label}`,
        title: tr("{0}特征类型：{1}", row.kind === "add_feature" ? tr("新增") : tr("移除"), row.featureType),
      });
      break;
    }
  }

  return hints;
}
