/**
 * Display-only Chinese names for document history entries (GeneCode 2026-10-22, F12).
 *
 * Stored labels are never rewritten: entries saved in earlier projects keep their English
 * text on disk. The history panel and the undo/redo status line map the known English labels
 * here, and unknown labels (for example an Agent proposal title) are shown as they are.
 */

import { currentLanguage } from "../i18n/language";

const EXACT_LABELS = new Map<string, string>([
  ["Edited sequence", "手动编辑序列"],
  ["Applied Agent proposal", "已应用的补丁"],
  ["Reverted Agent change", "撤销补丁的改动"],
]);

const ANNOTATION_VERBS = new Map<string, string>([
  ["Added", "添加"],
  ["Updated", "修改"],
  ["Deleted", "删除"],
]);

export function displayHistoryLabel(label: string): string {
  if (currentLanguage() === "en") {
    for (const [en, zh] of EXACT_LABELS) if (label === zh) return en;
    const restored = /^恢复为「([\s\S]*)」之(前|后)的版本$/.exec(label);
    if (restored) return `Restored ${restored[2] === "前" ? "before" : "after"} “${restored[1]}”`;
    const annotation = /^(添加|修改|删除)注释「([\s\S]*)」$/.exec(label);
    if (annotation) {
      for (const [en, zh] of ANNOTATION_VERBS) {
        if (annotation[1] === zh) return `${en} annotation “${annotation[2]}”`;
      }
    }
    return label;
  }
  const exact = EXACT_LABELS.get(label);
  if (exact !== undefined) return exact;

  const restored = /^Restored (before|after) “([\s\S]*)”$/.exec(label);
  if (restored) {
    return `恢复为「${restored[2]}」之${restored[1] === "before" ? "前" : "后"}的版本`;
  }

  const annotation = /^(Added|Updated|Deleted) annotation “([\s\S]*)”$/.exec(label);
  if (annotation) {
    const verb = ANNOTATION_VERBS.get(annotation[1] ?? "") ?? "";
    return `${verb}注释「${annotation[2] ?? ""}」`;
  }

  return label;
}
