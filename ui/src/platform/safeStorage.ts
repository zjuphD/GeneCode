/**
 * Safe storage wrapper for opaque-origin sandboxed iframes (MCP Apps / SEP-1865).
 *
 * Inside an opaque-origin iframe (`sandbox="allow-scripts"`), even accessing
 * `window.localStorage` throws `DOMException: SecurityError`. Fall back cleanly
 * to an in-memory map so UI preferences work without crashing or flashing errors.
 */

const memoryFallback = new Map<string, string>();

export function safeGetStorageItem(key: string): string | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // Opaque-origin sandbox or storage disabled
  }
  return memoryFallback.get(key) ?? null;
}

export function safeSetStorageItem(key: string, value: string): void {
  memoryFallback.set(key, value);
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Keep value in memory for the current iframe lifetime
  }
}

export function safeRemoveStorageItem(key: string): void {
  memoryFallback.delete(key);
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage denial
  }
}
