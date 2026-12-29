/** One language for the editor chrome. Never infer the language of an open document. */
export type Language = "zh" | "en";
export type LanguagePreference = "system" | Language;
type LanguageRpc = (settings: { preference?: LanguagePreference }) => Promise<Record<string, unknown>>;
const KEY = "genecode.ui.language";
const listeners = new Set<() => void>();
let preference: LanguagePreference = "system";
let system: Language | undefined;
let hostLocale: string | undefined;
let language: Language = "zh";
let rpc: LanguageRpc | undefined;
let saves = Promise.resolve();
let edited = false;
let volatile = false;

export function resolveLanguage(pref: LanguagePreference, locale?: string): Language {
  if (pref !== "system") return pref;
  return /^(zh|cmn|yue)(?:[-_.@]|$)/i.test(locale?.trim() ?? "") ? "zh" : "en";
}

function valid(pref: unknown): pref is LanguagePreference {
  return pref === "system" || pref === "zh" || pref === "en";
}

export const currentLanguage = () => language;
export const currentPreference = () => preference;
export const isTemporary = () => volatile;
export const languageSnapshot = () => preference + "-" + language + "-" + volatile;
export function subscribeLanguage(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function update() {
  language = resolveLanguage(preference, system ?? hostLocale ?? navigator.language ?? navigator.languages?.[0]);
  document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
  for (const fn of listeners) fn();
}

export function setHostLocale(locale: unknown) {
  if (typeof locale === "string" && locale.trim()) {
    hostLocale = locale;
    update();
  }
}

function storageEvent(event: StorageEvent) {
  if (rpc || event.key !== KEY) return;
  preference = valid(event.newValue) ? event.newValue : "system";
  update();
}

export function initializeLanguage() {
  // Sandboxed MCP panels may have memory-only storage. The desktop bridge
  // supplies the persisted choice independently, including for a cached bundle.
  const meta = document.querySelector<HTMLMetaElement>('meta[name="genecode-language"]');
  let local: string | null = null;
  try { local = localStorage.getItem(KEY); } catch { /* opaque origin */ }
  preference = valid(meta?.content) ? meta.content : valid(local) ? local : "system";
  const os = meta?.dataset.system;
  system = os === "zh" || os === "en" ? os : undefined;
  update();
  window.addEventListener("languagechange", update);
  window.addEventListener("storage", storageEvent);
}

function scheduleSave(value: LanguagePreference) {
  const write = rpc;
  if (!write) return;
  // A slow earlier write must not win over the user's last click.
  saves = saves.then(async () => {
    try {
      await write({ preference: value });
      volatile = false;
    } catch { volatile = true; }
    update();
  });
  return saves;
}

export async function connectLanguage(write: LanguageRpc) {
  rpc = write;
  const pending = edited;
  try {
    const data = await write({});
    if (data.system === "en" || data.system === "zh") system = data.system;
    if (!edited && valid(data.preference)) preference = data.preference;
    update();
    if (pending) await scheduleSave(preference);
  } catch { /* An older MCP server can still use local preferences. */ }
}

export function setLanguagePreference(next: LanguagePreference) {
  if (!valid(next)) return;
  edited = true;
  preference = next;
  try { localStorage.setItem(KEY, next); volatile = false; } catch { volatile = !rpc; }
  update();
  return scheduleSave(next);
}
