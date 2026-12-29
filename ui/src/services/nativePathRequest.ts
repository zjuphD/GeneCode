import { tr } from "../i18n/messages";
/** The deadline detects an absent host; it never times a human file choice. */
export function requestNativeFilePath(
  mode: "open" | "save",
  defaultName?: string,
): Promise<string | null | undefined> {
  if (typeof window === "undefined" || window.parent === window) return Promise.resolve(undefined);
  const host = window.parent;
  return new Promise((resolve, reject) => {
    const requestId = `path-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    let settled = false;
    let timer: number | null = null;
    const cleanup = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      window.removeEventListener("message", onMessage);
    };
    const finish = (path: string | null | undefined) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(path);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onMessage = (event: MessageEvent) => {
      // A sibling frame or an unrelated/old request cannot acknowledge the host.
      if (event.source !== host || typeof event.data !== "object" || event.data === null) return;
      const message = event.data as Record<string, unknown>;
      if (message.requestId !== requestId) return;
      if (message.type === "genecode:path-pending") {
        if (timer !== null) window.clearTimeout(timer);
        timer = null;
        return; // The native dialog is now open; wait for choice/cancel/error.
      }
      if (message.type !== "genecode:path-result") return;
      if (message.available !== true) return finish(undefined);
      if (typeof message.error === "string" && message.error !== "") return fail(new Error(message.error));
      if (message.path === null) return finish(null);
      if (typeof message.path === "string" && message.path !== "") return finish(message.path);
      fail(new Error(tr("原生文件选择器返回了无效结果，请重新选择文件。")));
    };
    window.addEventListener("message", onMessage);
    timer = window.setTimeout(() => finish(undefined), 12_000);
    try {
      host.postMessage({ type: "genecode:request-path", requestId, mode, defaultName }, "*");
    } catch (error) {
      fail(error instanceof Error ? error : new Error(tr("无法联系原生文件选择器。")));
    }
  });
}
