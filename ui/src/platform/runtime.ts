/**
 * Runtime detection for GeneCode UI:
 * - `mcp-app` — embedded inside an MCP Apps (SEP-1865) host such as Antigravity,
 *               Claude Desktop, ChatGPT, or Goose; communicates exclusively via
 *               `@modelcontextprotocol/ext-apps` (`app.callServerTool`).
 * - `server`  — served directly by a local HTTP backend (`/api/fs/*`).
 * - `browser` — standalone static preview with in-memory files.
 */

export type GeneCodeRuntime = "mcp-app" | "server" | "browser";

type ServerRuntimeInfo = {
  kind: "server";
  version?: string;
  trustedRoots?: string[];
};

declare global {
  interface Window {
    __GENECODE_MCP_APP__?: boolean;
    __GENECODE_SERVER__?: { token?: string; apiBase?: string };
  }
}

let detected: Promise<GeneCodeRuntime> | null = null;
let resolved: GeneCodeRuntime | null = null;
let serverInfo: ServerRuntimeInfo | null = null;
let mcpTrustedRoots: string[] = [];

export function isMcpAppRuntime(): boolean {
  if (typeof window === "undefined") return false;
  if (window.__GENECODE_MCP_APP__ === true) return true;
  if (import.meta.env?.VITE_GENECODE_MCP_APP === "1") return true;
  try {
    return new URLSearchParams(window.location.search).get("mcpApp") === "1";
  } catch {
    return false;
  }
}

export function setMcpTrustedRoots(roots: string[]): void {
  mcpTrustedRoots = Array.isArray(roots) ? [...roots] : [];
}

export function serverApiToken(): string | null {
  if (typeof window === "undefined") return null;
  const injected = window.__GENECODE_SERVER__?.token;
  if (typeof injected === "string" && injected.trim() !== "") return injected.trim();
  const fromEnv = import.meta.env?.VITE_GENE_CODE_API_TOKEN;
  if (typeof fromEnv === "string" && fromEnv.trim() !== "") return fromEnv.trim();
  return null;
}

export function serverTrustedRoots(): string[] {
  if (isMcpAppRuntime()) return mcpTrustedRoots;
  return serverInfo?.trustedRoots ?? [];
}

export function knownRuntime(): GeneCodeRuntime | null {
  if (isMcpAppRuntime()) return "mcp-app";
  return resolved;
}

export function detectRuntime(): Promise<GeneCodeRuntime> {
  if (typeof window === "undefined") return Promise.resolve("browser");
  if (isMcpAppRuntime()) {
    resolved = "mcp-app";
    return Promise.resolve("mcp-app");
  }
  if (detected === null) {
    const probeToken = serverApiToken();
    detected = fetch("./api/runtime", {
      headers: {
        accept: "application/json",
        ...(probeToken === null ? {} : { "X-GeneCode-Token": probeToken }),
      },
    })
      .then(async (response) => {
        if (!response.ok) return "browser" as GeneCodeRuntime;
        const payload = (await response.json()) as Partial<ServerRuntimeInfo> | null;
        if (payload?.kind !== "server") return "browser" as GeneCodeRuntime;
        serverInfo = {
          kind: "server",
          version: typeof payload.version === "string" ? payload.version : undefined,
          trustedRoots: Array.isArray(payload.trustedRoots) ? payload.trustedRoots : [],
        };
        return "server" as GeneCodeRuntime;
      })
      .catch(() => "browser" as GeneCodeRuntime)
      .then((kind) => {
        resolved = kind;
        return kind;
      });
  }
  return detected;
}
