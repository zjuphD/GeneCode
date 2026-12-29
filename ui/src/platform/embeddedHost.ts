import { createTheme, type Theme } from "@mui/material/styles";
import { isMcpAppRuntime } from "./runtime";

const panel = typeof location !== "undefined" ? new URLSearchParams(location.search).get("bioseekiPanel") : null;
function parentOrigin(): string {
  if (!panel || typeof window === "undefined" || window.parent === window) return "";
  try {
    const origin = new URL((location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins?.[0] || document.referrer).origin;
    return /^https?:\/\//.test(origin) ? origin : "";
  } catch {
    return "";
  }
}
const origin = parentOrigin();
export const isMcpApp = isMcpAppRuntime();
export const embedded = Boolean(origin) || isMcpApp;

export function postToHost(type: string, fields: Record<string, unknown> = {}) {
  if (origin && !isMcpApp) window.parent.postMessage({ ...fields, type, panelId: panel }, origin);
}
export function fromHost(event: MessageEvent) {
  return Boolean(origin) && !isMcpApp && event.source === window.parent && event.origin === origin && event.data?.panelId === panel;
}

type BindingToolbar = { bound: boolean; canBind: boolean; pending: boolean; documentKey: string; generation: number; hint: string };
let bindingToolbar: BindingToolbar | null = null;
const toolbarListeners = new Set<() => void>();
export function readBindingToolbar() { return bindingToolbar; }
export function subscribeBindingToolbar(listener: () => void) {
  if (!origin || isMcpApp) return () => {};
  toolbarListeners.add(listener);
  postToHost("genecode:toolbar-ready");
  return () => { toolbarListeners.delete(listener); };
}
if (origin && !isMcpApp) window.addEventListener("message", event => {
  if (!fromHost(event) || event.data.type !== "bioseeki:binding-toolbar") return;
  const { bound, canBind, pending } = event.data;
  if ([bound, canBind, pending].some(value => typeof value !== "boolean")) return;
  bindingToolbar = {
    bound,
    canBind,
    pending,
    documentKey: typeof event.data.documentKey === "string" ? event.data.documentKey : "",
    generation: Number.isSafeInteger(event.data.generation) ? event.data.generation : -1,
    hint: typeof event.data.hint === "string" ? event.data.hint : "",
  };
  for (const listener of toolbarListeners) listener();
});

const tokens = {
  bg: ["--color-bg", "--sidebar-bg"],
  surface: ["--color-surface", "--agent-bg"],
  raised: ["--color-surface-raised"],
  subtle: ["--color-bg-subtle"],
  border: ["--color-border"],
  divider: ["--color-border-subtle"],
  ink: ["--color-text", "--color-command"],
  secondary: ["--color-text-secondary", "--color-command-hover"],
  muted: ["--color-text-muted"],
  accent: ["--color-accent", "--color-accent-hover", "--color-selection-border"],
  selection: ["--color-selection", "--color-accent-subtle"],
};
export type HostColors = Record<keyof typeof tokens, string>;
export interface HostPalette { mode: "light" | "dark"; colors: HostColors }
let palette: HostPalette | null = null;
const listeners = new Set<() => void>();

export function subscribeHostTheme(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function hostPalette() { return palette; }

export function applyExternalHostPalette(next: HostPalette, fontFamily?: string) {
  if (typeof document === "undefined") return;
  for (const [key, names] of Object.entries(tokens)) {
    const val = next.colors[key as keyof typeof tokens];
    if (typeof val === "string" && val.trim()) {
      for (const name of names) document.documentElement.style.setProperty(name, val);
    }
  }
  if (typeof fontFamily === "string" && fontFamily.length <= 512) {
    document.documentElement.style.setProperty("--gc-ui-font", fontFamily);
  }
  palette = next;
  document.documentElement.dataset.theme = next.mode;
  for (const listener of listeners) listener();
}

const MUI_SAFE_COLOR = /^(?:#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})|rgba?\([^)]+\)|hsla?\([^)]+\))$/i;

function muiColor(value: string | undefined, fallback: string): string {
  return typeof value === "string" && MUI_SAFE_COLOR.test(value.trim()) ? value.trim() : fallback;
}

export function shellTheme(base: Theme, nextPalette: HostPalette | null): Theme {
  if (!nextPalette) return base;
  const c = nextPalette.colors;
  const dark = nextPalette.mode === "dark";
  try {
    return createTheme(base, {
      palette: {
        mode: nextPalette.mode,
        primary: {
          main: muiColor(c.accent, dark ? "#60a5fa" : "#2563eb"),
          dark: muiColor(c.accent, dark ? "#60a5fa" : "#2563eb"),
          light: muiColor(c.selection, dark ? "#3b82f6" : "#93c5fd"),
          contrastText: muiColor(c.raised, dark ? "#181c23" : "#ffffff"),
        },
        background: {
          default: muiColor(c.bg, dark ? "#13161b" : "#faf9f5"),
          paper: muiColor(c.raised, dark ? "#1e232c" : "#f3f1ea"),
        },
        text: {
          primary: muiColor(c.ink, dark ? "#edf1f7" : "#1c1f24"),
          secondary: muiColor(c.secondary, dark ? "#aeb8c7" : "#555a63"),
        },
        divider: muiColor(c.divider, dark ? "#252c38" : "#eae7df"),
      },
      components: {
        MuiCssBaseline: { styleOverrides: { "::selection": { backgroundColor: c.selection } } },
        MuiDrawer: { styleOverrides: { paper: { borderColor: c.divider } } },
      },
    });
  } catch {
    return base;
  }
}

if (embedded && typeof document !== "undefined") {
  document.documentElement.dataset.bioseekiEmbedded = "true";
}

if (origin && !isMcpApp) {
  window.addEventListener("message", event => {
    if (!fromHost(event) || event.data.type !== "bioseeki:theme-sync") return;
    const { mode, colors, fontFamily } = event.data;
    if ((mode !== "dark" && mode !== "light") || !colors) return;
    for (const key of Object.keys(tokens)) {
      if (typeof colors[key] !== "string" || !/^(?:#[\da-f]{6}(?:[\da-f]{2})?|rgba?\([\d\s,.%]+\))$/i.test(colors[key])) return;
    }
    applyExternalHostPalette({ mode, colors }, typeof fontFamily === "string" ? fontFamily : undefined);
  });
  postToHost("genecode:theme-request");
}
