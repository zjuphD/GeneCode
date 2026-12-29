import { tr } from "../i18n/messages";
/** Versioned display state from the editor; never inferred from DNA annotations. */
export const TRANSLATION_MODES = ["cds", "off", "frame1", "forward", "six"] as const;
export type TranslationMode = typeof TRANSLATION_MODES[number];
export type EditorViewMode = "map" | "sequence" | "split";
export type EditorUiState = { schemaVersion: 1; viewMode: EditorViewMode; translationMode: TranslationMode };
export const EDITOR_CAPABILITIES = {
  schemaVersion: 1,
  translationDisplay: { modes: [...TRANSLATION_MODES], command: "translation" },
} as const;

export function normalizeEditorUi(value: unknown): EditorUiState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== 3 || row.schemaVersion !== 1 ||
      !["map", "sequence", "split"].includes(row.viewMode as string) ||
      !TRANSLATION_MODES.includes(row.translationMode as TranslationMode)) return null;
  return { schemaVersion: 1, viewMode: row.viewMode as EditorViewMode, translationMode: row.translationMode as TranslationMode };
}

/** A display command uses the same callback as the toolbar and then reports reality. */
export async function executeTranslationDisplayCommand(
  args: Record<string, unknown>,
  editor: {
    readUi: () => unknown;
    changeMode: (mode: TranslationMode) => void;
    report: () => Promise<boolean>;
  },
): Promise<{ ok: boolean; detail?: string; error?: string; editorUi?: EditorUiState }> {
  const mode = args.mode;
  if (Object.keys(args).length !== 1 || !TRANSLATION_MODES.includes(mode as TranslationMode)) {
    return { ok: false, error: tr("translation 只接受 mode: cds / off / frame1 / forward / six") };
  }
  if (!normalizeEditorUi(editor.readUi())) return { ok: false, error: tr("编辑器尚未报告显示状态；未执行翻译显示命令") };
  editor.changeMode(mode as TranslationMode);
  const actual = normalizeEditorUi(editor.readUi());
  if (!actual || actual.translationMode !== mode) return { ok: false, error: tr("翻译显示状态未同步；不能确认命令完成") };
  if (!await editor.report()) return { ok: false, error: tr("显示已改变，但上下文上报失败；不能确认宿主已读到状态"), editorUi: actual };
  // Read once more after the awaited report: a concurrent toolbar change must
  // not be acknowledged as the requested mode.
  const confirmed = normalizeEditorUi(editor.readUi());
  if (!confirmed || confirmed.translationMode !== mode || confirmed.viewMode !== actual.viewMode) {
    return { ok: false, error: tr("上报期间显示状态已改变；请读取当前状态"), ...(confirmed ? { editorUi: confirmed } : {}) };
  }
  return { ok: true, detail: tr("翻译显示已切换为 {0}；未修改序列", mode), editorUi: confirmed };
}
