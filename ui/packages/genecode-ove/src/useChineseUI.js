// GeneCode: OVE mounts a separate React tree. Subscribe without recreating the editor.
import { useSyncExternalStore } from "react";
import { currentLanguage, subscribeLanguage } from "../../../src/i18n/language";

export function useChineseUI() {
  return useSyncExternalStore(subscribeLanguage, currentLanguage) === "zh";
}
