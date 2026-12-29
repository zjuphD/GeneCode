export type ThemePref = "light" | "dark" | "glass" | "system";
export type ResolvedTheme = "light" | "dark" | "glass";

const KEY = "genecode.theme.pref";
const listeners = new Set<() => void>();
interface SystemThemeMediaQuery {
  matches: boolean;
  addEventListener: (type: string, listener: (event: MediaQueryListEvent) => void) => void;
}

const systemDark: SystemThemeMediaQuery =
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : {
        matches: false,
        addEventListener: () => undefined,
      };

/** Desktop glass hook is a no-op in browser / MCP App builds. */
async function syncWindowGlass(_enabled: boolean): Promise<void> {
  return;
}

export function getThemePref(): ThemePref {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === "light" || raw === "dark" || raw === "glass" || raw === "system") {
      return raw;
    }
  } catch {
    // storage unavailable — fall through to system
  }
  return "system";
}

export function resolveTheme(pref: ThemePref): ResolvedTheme {
  if (pref === "system") return systemDark.matches ? "dark" : "light";
  return pref;
}

/** Stamp the resolved theme on <html> so CSS tokens and the MUI theme agree,
 *  and keep the native window material in step with the glass preference. */
function apply(): ResolvedTheme {
  const host = document.documentElement;
  if (host.dataset.bioseekiEmbedded && (host.dataset.theme === "light" || host.dataset.theme === "dark")) return host.dataset.theme;
  const resolved = resolveTheme(getThemePref());
  document.documentElement.dataset.theme = resolved;
  void syncWindowGlass(resolved === "glass");
  return resolved;
}

export function setThemePref(pref: ThemePref): void {
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    // keep the in-memory choice even when storage is unavailable
  }
  apply();
  emit();
}

function emit(): void {
  listeners.forEach((listener) => listener());
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

systemDark.addEventListener("change", () => {
  if (getThemePref() === "system") {
    apply();
    emit();
  }
});

// Resolve before first paint so the shell never flashes the wrong theme.
apply();
