/**
 * Updater shim for standalone web / MCP App builds (desktop Tauri shell removed).
 */

import { version } from "../../package.json";
import { tr } from "../i18n/messages";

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
  return version;
}

export const checkForUpdates: (timeoutMs?: number) => Promise<UpdateCheckResult> = async () => {
  return {
    kind: "unavailable",
    reason: "not-desktop",
    message: tr("请通过安装包或插件宿主更新 GeneCode。"),
  };
};

export const downloadAndInstall: (
  update: AvailableUpdate,
  onProgress: (progress: UpdateProgress) => void,
) => Promise<void> = async () => undefined;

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
