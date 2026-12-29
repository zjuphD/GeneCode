/**
 * Sequence file service for standalone GeneCode UI (MCP App, HTTP server, and browser runtimes).
 * Zero desktop Tauri dependencies.
 */

import { tr } from "../i18n/messages";
import { detectRuntime } from "../platform/runtime";
import {
  chooseServerSavePath,
  chooseServerSequencePath,
  readSequenceFromServer,
  writeSequenceToServer,
} from "./serverFiles";

const BROWSER_SEQUENCE_ACCEPT = [
  ".gb",
  ".gbk",
  ".fasta",
  ".fa",
  ".fna",
  ".dna",
  ".ab1",
  ".abi",
].join(",");

const browserFiles = new Map<string, File>();

function chooseBrowserSequenceFile(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = BROWSER_SEQUENCE_ACCEPT;
    input.style.display = "none";
    document.body.appendChild(input);

    let settled = false;
    const finish = (path: string | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("focus", handleWindowFocus);
      input.remove();
      resolve(path);
    };
    const handleWindowFocus = () => {
      window.setTimeout(() => {
        if (!input.files?.length) finish(null);
      }, 350);
    };

    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      browserFiles.set(file.name, file);
      finish(file.name);
    });
    window.addEventListener("focus", handleWindowFocus);
    input.click();
  });
}

function downloadBrowserFile(
  path: string,
  contents: string | Uint8Array,
): void {
  const filename = path.split(/[\\/]/).pop() || "sequence.gb";
  const blob =
    contents instanceof Uint8Array
      ? new Blob([contents.buffer as ArrayBuffer], { type: "application/octet-stream" })
      : new Blob([contents], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function readBrowserFile(
  file: File,
  binary: boolean,
): Promise<string | Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error(tr("无法读取这个文件")));
    reader.onload = () => {
      if (binary) {
        if (!(reader.result instanceof ArrayBuffer)) {
          reject(new Error(tr("无法读取这个序列文件")));
          return;
        }
        resolve(new Uint8Array(reader.result));
        return;
      }
      resolve(typeof reader.result === "string" ? reader.result : "");
    };
    if (binary) reader.readAsArrayBuffer(file);
    else reader.readAsText(file);
  });
}

function isBinarySequencePath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith(".dna") || lower.endsWith(".ab1") || lower.endsWith(".abi");
}

export async function chooseSequenceFile(): Promise<string | null> {
  const runtime = await detectRuntime();
  if (runtime === "server") return chooseServerSequencePath();
  return chooseBrowserSequenceFile();
}

export async function readSequenceFile(
  path: string,
): Promise<string | Uint8Array> {
  const runtime = await detectRuntime();
  if (runtime === "server") return readSequenceFromServer(path);
  const file = browserFiles.get(path);
  if (!file) throw new Error(tr("选中的文件已经不可用，请重新选择"));
  return readBrowserFile(file, isBinarySequencePath(path));
}

export async function chooseSavePath(
  defaultName: string,
  currentPath?: string,
): Promise<string | null> {
  const runtime = await detectRuntime();
  if (runtime === "server") return chooseServerSavePath(defaultName, currentPath);
  return defaultName;
}

export async function writeSequenceFile(
  path: string,
  contents: string | Uint8Array,
): Promise<void> {
  const runtime = await detectRuntime();
  if (runtime === "server") return writeSequenceToServer(path, contents);
  downloadBrowserFile(path, contents);
}

export async function confirmDiscardChanges(): Promise<boolean> {
  // Handled via sandbox-safe in-app ConfirmDialog in App.tsx.
  return true;
}
