/**
 * Updater shim for standalone web / MCP App builds (desktop Tauri shell removed).
 */

export function isTauriRuntime(): boolean {
  return false;
}

export interface AvailableUpdate {
  version: string;
  currentVersion: string;
  date?: string;
  body?: string;
  sizeHint?: number;
  raw: unknown;
}

export type UpdateCheckResult =
  | { kind: "current" }
  | { kind: "available"; update: AvailableUpdate }
  | {
      kind: "unavailable";
      reason: "not-desktop" | "not-configured" | "error";
      message: string;
    };

export type UpdateProgress =
  | { phase: "started"; totalBytes?: number }
  | { phase: "progress"; downloadedBytes: number; totalBytes?: number }
  | { phase: "finished" };

export async function isUpdaterConfigured(): Promise<boolean> {
  return false;
}

export async function getAppVersion(): Promise<string | null> {
  return "0.2.0";
}

export async function checkForUpdates(_timeoutMs = 10_000): Promise<UpdateCheckResult> {
  return {
    kind: "unavailable",
    reason: "not-desktop",
    message: "GeneCode MCP App updates are managed through your package manager or plugin host.",
  };
}

export async function downloadAndInstall(
  _update: AvailableUpdate,
  _onProgress: (progress: UpdateProgress) => void,
): Promise<void> {
  return;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${i === 0 || value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}
