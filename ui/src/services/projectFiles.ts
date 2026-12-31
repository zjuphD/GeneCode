/**
 * Browser / MCP App file access for portable GeneCode project bundles.
 * React components only deal with text and paths; platform details stay here.
 */

import { pickBrowserFile } from "./browserFilePicker";

/** Open a GeneCode project bundle and return its contents. */
export async function openProjectFile(): Promise<{
  path: string | null;
  contents: string;
} | null> {
  const file = await pickBrowserFile(".genecode.json,.json,application/json");
  if (!file) return null;
  return { path: null, contents: await file.text() };
}

function ensureProjectExtension(name: string): string {
  const trimmed = name.trim() || "GeneCode project";
  return /\.genecode\.json$/i.test(trimmed) ? trimmed : `${trimmed}.genecode.json`;
}

/** Save a GeneCode project bundle and return its filename. */
export async function saveProjectFile(
  defaultName: string,
  contents: string,
  currentPath?: string | null,
): Promise<string | null> {
  // Browser downloads never overwrite a caller-supplied native path.
  void currentPath;
  const filename = ensureProjectExtension(defaultName);
  const blob = new Blob([contents], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  return filename;
}
