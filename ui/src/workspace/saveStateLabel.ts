import { tr } from "../i18n/messages";
/**
 * Top-bar save chip (GeneCode 2026-10-22, F8). It only describes the relation between the
 * open sequence and its file; autosave to this browser is not promised as "saved".
 */

export interface SaveStateChipInput {
  /** True when the last autosave to this browser failed. */
  hasError: boolean;
  /** Path of the file the sequence was opened from or saved to; null when never saved as a file. */
  filePath: string | null;
  /** True when the sequence has edits that the file does not have. */
  isDirty: boolean;
}

export function saveStateChipLabel(state: SaveStateChipInput): string {
  if (state.hasError) return tr("自动保存失败");
  if (state.filePath === null) return tr("还没保存成文件");
  return state.isDirty ? tr("有改动未写入文件") : tr("已写入文件");
}
