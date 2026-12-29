/**
 * Server-runtime file access (`server` in `src/platform/runtime.ts`).
 *
 * The desktop build reaches the filesystem through Tauri IPC. When the editor is
 * embedded in an external host (BioSeeki's right sidebar) there is no IPC, so the
 * same operations go to `/api/fs/*` on the page's own origin. The server confines
 * every path to its trusted roots and enforces the usual bearer token for writes.
 *
 * Version guard: the sha256 returned by a read is remembered per path and sent
 * back on the next write, so a file that changed in another window is refused
 * instead of silently overwritten. It mirrors what `browserFiles` does for the
 * in-memory browser runtime.
 */

import { tr } from "../i18n/messages";
import { serverApiToken, serverTrustedRoots } from "../platform/runtime";
import { requestNativeFilePath } from "./nativePathRequest";

const READ_TIMEOUT_MS = 30_000;
const WRITE_TIMEOUT_MS = 30_000;

/** sha256 of the last read, per path — the optimistic-concurrency token. */
const serverDigests = new Map<string, string>();

/** The path chosen in this session, so a save has somewhere to default to. */
let lastServerPath: string | null = null;

export function lastServerSequencePath(): string | null {
  return lastServerPath;
}

async function requestWithTimeout(
  input: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Headers for any `/api/fs/*` call. Reads are token-gated too (the server treats
 * them like the journal routes), so the token goes on GETs as well as writes.
 */
function authHeaders(): Record<string, string> {
  const token = serverApiToken();
  return {
    accept: "application/json",
    ...(token === null ? {} : { "X-GeneCode-Token": token }),
  };
}

async function readError(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: unknown };
    if (typeof payload?.error === "string" && payload.error !== "") return payload.error;
  } catch {
    // Non-JSON error bodies are still errors; fall through to the status line.
  }
  return `HTTP ${response.status}`;
}

/**
 * Read one document. Text formats come back as a string; binary formats
 * (SnapGene/ABI) come back as bytes, decided by the server's content sniffing
 * rather than by the extension, so a mislabelled file cannot be corrupted.
 */
export async function readSequenceFromServer(
  path: string,
): Promise<string | Uint8Array> {
  const response = await requestWithTimeout(
    `./api/fs/read?path=${encodeURIComponent(path)}`,
    { headers: authHeaders() },
    READ_TIMEOUT_MS,
  );
  if (!response.ok) throw new Error(await readError(response));
  const payload = (await response.json()) as {
    path?: string;
    text?: string;
    base64?: string;
    sha256?: string;
  };
  if (typeof payload.sha256 === "string") serverDigests.set(payload.path ?? path, payload.sha256);
  lastServerPath = payload.path ?? path;
  if (typeof payload.text === "string") return payload.text;
  if (typeof payload.base64 === "string") {
    const binary = atob(payload.base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  throw new Error(tr("服务端返回的文档既没有 text 也没有 base64。"));
}

/** Write one document, refusing to clobber a version the caller never read. */
export async function writeSequenceToServer(
  path: string,
  contents: string | Uint8Array,
): Promise<void> {
  const body =
    contents instanceof Uint8Array
      ? { path, base64: bytesToBase64(contents) }
      : { path, text: contents };
  const expected = serverDigests.get(path);
  const response = await requestWithTimeout(
    "./api/fs/write",
    {
      method: "POST",
      headers: { ...authHeaders(), "content-type": "application/json" },
      body: JSON.stringify(expected === undefined ? body : { ...body, expectedSha256: expected }),
    },
    WRITE_TIMEOUT_MS,
  );
  if (!response.ok) throw new Error(await readError(response));
  const payload = (await response.json()) as { path?: string; sha256?: string };
  if (typeof payload.sha256 === "string") serverDigests.set(payload.path ?? path, payload.sha256);
  lastServerPath = payload.path ?? path;
}

/** Directory feed for the path picker. */
export async function listServerDirectory(
  dir: string,
): Promise<Array<{ name: string; path: string; isDir: boolean }>> {
  const response = await requestWithTimeout(
    `./api/fs/list?dir=${encodeURIComponent(dir)}`,
    { headers: authHeaders() },
    READ_TIMEOUT_MS,
  );
  if (!response.ok) throw new Error(await readError(response));
  const payload = (await response.json()) as {
    entries?: Array<{ name: string; path: string; isDir: boolean }>;
  };
  return payload.entries ?? [];
}

/**
 * Pick a path **inside the page**, by browsing.
 *
 * Why not `window.prompt`: when the editor is embedded in a cross-origin iframe
 * (BioSeeki's right sidebar) Chrome suppresses modal dialogs from the frame, so
 * "打开 / 另存为" silently did nothing (A-EMBED-013). And asking a human to type an
 * absolute path is hostile anyway — the first accepted default was the trusted root
 * itself, which the server rightly rejected with "不是文件".
 *
 * So this is a real browser over `/api/fs/list` (the server confines every listing to
 * its trusted roots): directories are navigable, sequence files are clickable, and
 * the path field stays as a manual escape hatch.
 */
const SEQUENCE_EXTENSIONS = [".gb", ".gbk", ".gbf", ".fasta", ".fa", ".fna", ".dna", ".ab1", ".abi", ".txt"];

type PickerMode = "open" | "save";

function isSequenceFile(name: string): boolean {
  const lower = name.toLowerCase();
  return SEQUENCE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/**
 * Ask the embedding host for a path through the **OS-native dialog** (A-EMBED-014).
 *
 * A web page cannot open one, but our host (BioSeeki runs in Electron) can. Returns
 * `undefined` when the host cannot do it — not embedded, no Electron API, or no
 * host acknowledgment in time — so the caller can fall back to the in-page browser.
 * Once acknowledged, choosing a file has no human deadline. Grant/API errors are
 * propagated to the editor and never interpreted as absence of native support. A `null`
 * path means the user cancelled the native dialog: that is an answer, not a failure.
 */
const requestNativePath = requestNativeFilePath;

function parentOf(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  const index = trimmed.lastIndexOf("/");
  return index <= 0 ? "/" : trimmed.slice(0, index);
}

async function pickPath(options: {
  mode: PickerMode;
  message: string;
  startDir: string;
  defaultName?: string;
}): Promise<string | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    let currentDir = options.startDir;
    let chosen: string | null = null;

    const overlay = document.createElement("div");
    overlay.setAttribute("data-genecode-path-picker", "");
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.32)";
    const card = document.createElement("div");
    card.style.cssText =
      "width:min(620px,90vw);max-height:78vh;background:var(--bg-elevated,#fff);color:var(--text,#111827);" +
      "border:1px solid var(--border,rgba(15,23,42,.15));border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:9px;" +
      "font:13px/1.55 system-ui,-apple-system,'PingFang SC',sans-serif;box-shadow:0 18px 48px rgba(15,23,42,.28)";
    const title = document.createElement("div");
    title.textContent = options.message;
    title.style.cssText = "font-weight:600;font-size:13.5px";
    const dirLine = document.createElement("div");
    dirLine.style.cssText = "display:flex;gap:6px;align-items:center;font-size:12px;color:var(--text-muted,#6b7280)";
    const up = document.createElement("button");
    up.type = "button";
    up.textContent = tr("↑ 上一层");
    // 受信目录之上不是我们的地盘（服务端会 400），所以到边界就把按钮禁掉，
    // 而不是让用户点出错误提示 —— 实测：在根目录点"上一层"会走到 /Users 然后报
    // "路径不在受信目录内：/Users"。
    const roots = serverTrustedRoots();
    const atRootBoundary = (dir: string): boolean => {
      const normalized = dir.replace(/\/+$/, "");
      return roots.some((root) => normalized === root.replace(/\/+$/, ""));
    };
    up.style.cssText = "padding:2px 8px;border-radius:6px;border:1px solid var(--border,rgba(15,23,42,.2));background:transparent;color:inherit;cursor:pointer";
    const dirText = document.createElement("span");
    dirText.style.cssText = "font-family:ui-monospace,Menlo,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
    dirLine.append(up, dirText);

    const list = document.createElement("div");
    list.style.cssText = "flex:1;min-height:120px;overflow:auto;border:1px solid var(--border,rgba(15,23,42,.14));border-radius:8px;padding:4px";

    const nameRow = document.createElement("div");
    nameRow.style.cssText = "display:flex;gap:8px;align-items:center";
    const nameLabel = document.createElement("span");
    nameLabel.textContent = tr("文件名");
    nameLabel.style.cssText = "font-size:12px;color:var(--text-muted,#6b7280)";
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.value = options.defaultName ?? "";
    nameInput.style.cssText =
      "flex:1;padding:6px 8px;border:1px solid var(--border,rgba(15,23,42,.25));border-radius:7px;background:transparent;color:inherit;font:12.5px ui-monospace,Menlo,monospace";

    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px;justify-content:flex-end";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = tr("取消");
    cancel.style.cssText = "padding:5px 12px;border-radius:7px;border:1px solid var(--border,rgba(15,23,42,.2));background:transparent;color:inherit;cursor:pointer";
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.textContent = options.mode === "open" ? tr("打开") : tr("保存");
    confirm.style.cssText = "padding:5px 12px;border-radius:7px;border:0;background:#2F6E8E;color:#fff;cursor:pointer";
    row.append(cancel, confirm);

    const finish = (value: string | null) => {
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      resolve(value);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish(null);
      }
    };

    const renderEntries = (entries: Array<{ name: string; path: string; isDir: boolean }>) => {
      list.textContent = "";
      if (entries.length === 0) {
        const empty = document.createElement("div");
        empty.textContent = tr("（这个目录里没有可用的文件）");
        empty.style.cssText = "padding:8px;color:var(--text-muted,#6b7280);font-size:12px";
        list.append(empty);
        return;
      }
      for (const entry of entries) {
        if (!entry.isDir && !isSequenceFile(entry.name)) continue;
        const item = document.createElement("button");
        item.type = "button";
        item.style.cssText =
          "display:flex;width:100%;gap:8px;align-items:baseline;padding:4px 8px;border:0;border-radius:6px;background:transparent;" +
          "color:inherit;cursor:pointer;text-align:left;font:12.5px/1.5 inherit";
        item.onmouseenter = () => (item.style.background = "var(--bg-hover,rgba(15,23,42,.06))");
        item.onmouseleave = () => (item.style.background = "transparent");
        const glyph = document.createElement("span");
        glyph.textContent = entry.isDir ? "▸" : "·";
        glyph.style.cssText = "width:12px;color:var(--text-muted,#6b7280)";
        const label = document.createElement("span");
        label.textContent = entry.name;
        label.style.cssText = entry.isDir ? "font-weight:500" : "font-family:ui-monospace,Menlo,monospace";
        item.append(glyph, label);
        item.addEventListener("click", () => {
          if (entry.isDir) {
            chosen = null;
            void load(entry.path);
            return;
          }
          chosen = entry.path;
          nameInput.value = entry.name;
        });
        item.addEventListener("dblclick", () => {
          if (!entry.isDir) finish(entry.path);
        });
        list.append(item);
      }
    };

    const load = async (dir: string) => {
      if (atRootBoundary(dir) || roots.length === 0) {
        up.disabled = atRootBoundary(dir);
        up.style.opacity = up.disabled ? "0.45" : "1";
        up.style.cursor = up.disabled ? "default" : "pointer";
      } else {
        up.disabled = false;
        up.style.opacity = "1";
        up.style.cursor = "pointer";
      }
      dirText.textContent = dir;
      list.textContent = tr("读取中…");
      try {
        const entries = await listServerDirectory(dir);
        currentDir = dir;
        renderEntries(entries);
      } catch (error) {
        list.textContent = tr("读不到这个目录：{0}", error instanceof Error ? error.message : String(error));
      }
    };

    up.addEventListener("click", () => {
      if (atRootBoundary(currentDir)) return;   // 到边界：不动
      const parent = parentOf(currentDir);
      if (roots.some((root) => !parent.startsWith(root.replace(/\/+$/, "")))) return;
      void load(parent);
    });
    cancel.addEventListener("click", () => finish(null));
    overlay.addEventListener("mousedown", (event) => {
      if (event.target === overlay) finish(null);
    });
    confirm.addEventListener("click", () => {
      const name = nameInput.value.trim();
      if (name === "") return finish(null);
      if (name.startsWith("/")) return finish(name);
      const base = currentDir.replace(/\/+$/, "");
      if (options.mode === "open") {
        if (chosen !== null) return finish(chosen);
        // 没点文件、而是手输了一个名字：没有序列后缀就先当成目录进去（否则用户
        // 想看别的目录只能手打绝对路径）；有后缀就当文件打开。
        if (!isSequenceFile(name)) {
          listServerDirectory(`${base}/${name}`)
            .then((entries) => {
              currentDir = `${base}/${name}`;
              dirText.textContent = currentDir;
              renderEntries(entries);
              nameInput.value = "";
            })
            .catch(() => finish(`${base}/${name}`));
          return;
        }
      }
      finish(`${base}/${name}`);
    });
    nameInput.placeholder = roots.length > 0 ? tr("受信目录：{0}", roots.join("、")) : tr("绝对路径");
    nameInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        confirm.click();
      }
    });

    // 文件名行在两种模式都要有：打开模式下它是"手输路径"的逃生口，而且
    // nameInput 只能挂在 nameRow 里（之前只在 save 模式 append nameRow，导致
    // 打开模式里输入框根本不在 DOM 上 —— 实测点了没反应就是这样来的）。
    nameRow.append(nameLabel, nameInput);
    card.append(title, dirLine, list, nameRow, row);
    overlay.append(card);
    document.addEventListener("keydown", onKey, true);
    document.body.append(overlay);
    void load(options.startDir);
  });
}

/** Pick a sequence file to open by browsing the trusted roots. */
export async function chooseServerSequencePath(): Promise<string | null> {
  // 原生对话框优先（用户在 Mac 上明确要它）；拿不到才退回页面内的浏览器。
  const native = await requestNativePath("open");
  if (native !== undefined) return native;
  const root = serverTrustedRoots()[0] ?? "";
  const candidate = lastServerPath !== null && lastServerPath !== "" ? parentOf(lastServerPath) : root;
  const startDir = candidate.startsWith(root) && root !== "" ? candidate : root;
  return pickPath({ mode: "open", message: tr("打开序列文件"), startDir });
}

/** Pick where to save by browsing; the file name is edited in the dialog. */
export async function chooseServerSavePath(defaultName: string, currentPath?: string): Promise<string | null> {
  const native = await requestNativePath("save", currentPath ?? defaultName);
  if (native !== undefined) return native;
  const root = serverTrustedRoots()[0] ?? "";
  const startDir = currentPath !== undefined && currentPath !== null && currentPath !== ""
    ? parentOf(currentPath)
    : lastServerPath !== null && lastServerPath !== "" ? parentOf(lastServerPath) : root;
  return pickPath({ mode: "save", message: tr("另存为"), startDir, defaultName });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}
