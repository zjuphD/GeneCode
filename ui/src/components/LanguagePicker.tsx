import { useSyncExternalStore } from "react";
import { Languages } from "lucide-react";
import {
  currentLanguage, currentPreference, isTemporary, languageSnapshot, setLanguagePreference,
  subscribeLanguage, type LanguagePreference,
} from "../i18n/language";
import "./LanguagePicker.css";

export function LanguagePicker({ compact = false }: { compact?: boolean }) {
  useSyncExternalStore(subscribeLanguage, languageSnapshot);
  const en = currentLanguage() === "en";
  const label = en ? "Language" : "语言";
  const temporary = isTemporary() ? (en ? "Session only" : "仅本次有效") : "";
  return (
    <label className={compact ? "gc-language gc-language--compact" : "gc-language"}
      title={temporary || (en ? "Language / 语言" : "语言 / Language")}>
      <Languages size={16} aria-hidden="true" />
      <span aria-hidden="true">{compact ? (en ? "EN" : "中") : label}</span>
      <select aria-label={label} value={currentPreference()}
        onChange={e => void setLanguagePreference(e.target.value as LanguagePreference)}>
        <option value="system">{en ? "System default" : "跟随系统"}</option>
        <option value="zh" lang="zh-CN">简体中文</option>
        <option value="en" lang="en">English</option>
      </select>
      {temporary && <small role="status" aria-label={temporary}>{compact ? "!" : temporary}</small>}
    </label>
  );
}
