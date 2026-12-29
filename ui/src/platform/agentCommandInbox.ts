/**
 * Host command channel shared by the app, lazy editor host, and MCP App bridge.
 * Each request executes at most once for this frame's lifetime.
 */
import { tr } from "../i18n/messages";
import type { EditorUiState } from "./editorUiState";

export type AgentCommandReceipt = {
  documentId: string;
  revision: string | number | null;
  sequenceHash: string;
  selection?: { start: number; end: number; wrapsOrigin?: boolean } | null;
  at: string;
};

export type AgentCommandOutcome = {
  ok: boolean;
  detail?: string;
  error?: string;
  editorUi?: EditorUiState;
  receipt?: AgentCommandReceipt;
  documentResult?: import("./documentCommands").DocumentCommandResult;
};

type AgentCommandHandler = (args: Record<string, unknown>) => AgentCommandOutcome | Promise<AgentCommandOutcome>;

export const COMMAND_MESSAGE = "bioseeki:command";
export const COMMAND_RESULT_MESSAGE = "bioseeki:command-result";

const handlers = new Map<string, AgentCommandHandler>();
const requests = new Map<string, { signature: string; response?: Record<string, unknown> }>();
const MAX_REQUESTS = 4096;
let subscriptions = 0;
let listeningWindow: Window | null = null;

export function registerAgentCommand(name: string, handler: AgentCommandHandler): () => void {
  handlers.set(name, handler);
  return () => {
    if (handlers.get(name) === handler) handlers.delete(name);
  };
}

export function listAgentCommands(): string[] {
  return [...handlers.keys()].sort();
}

export function agentCommandDiagnostics(): Record<string, unknown> {
  return { registeredCommands: listAgentCommands(), trackedRequests: requests.size };
}

/** Execute a registered command directly from the MCP App bridge (with idempotency). */
export async function dispatchLocalAgentCommand(
  requestId: string,
  command: string,
  args: Record<string, unknown> = {},
): Promise<AgentCommandOutcome> {
  const sig = JSON.stringify({ command, args });
  const existing = requests.get(requestId);
  if (existing) {
    if (existing.signature !== sig) return { ok: false, error: "requestId already used for a different command" };
    if (existing.response) return existing.response as unknown as AgentCommandOutcome;
    return { ok: true, detail: "in-flight" };
  }
  const handler = handlers.get(command);
  if (!handler) {
    return { ok: false, error: `Unknown command "${command}"; available: ${listAgentCommands().join(", ")}` };
  }
  const entry: { signature: string; response?: Record<string, unknown> } = { signature: sig };
  requests.set(requestId, entry);
  try {
    const outcome = await Promise.resolve(handler(args));
    entry.response = outcome as unknown as Record<string, unknown>;
    return outcome;
  } catch (error) {
    const fail: AgentCommandOutcome = { ok: false, error: error instanceof Error ? error.message : String(error) };
    entry.response = fail as unknown as Record<string, unknown>;
    return fail;
  }
}

function reply(host: Window, payload: Record<string, unknown>): void {
  if (host.parent !== host) host.parent.postMessage(payload, "*");
}

function jsonValue(value: unknown, depth = 0): unknown {
  if (depth > 32) throw new Error(tr("命令参数嵌套过深"));
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map((row) => jsonValue(row, depth + 1));
  if (typeof value === "object" && value !== null) {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new Error(tr("命令参数须为 JSON 对象"));
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, jsonValue((value as Record<string, unknown>)[key], depth + 1)]),
    );
  }
  throw new Error(tr("命令参数须为有限 JSON 值"));
}

function onMessage(event: MessageEvent): void {
  const host = listeningWindow;
  if (!host || host.parent === host || event.source !== host.parent) return;
  const data: unknown = event.data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) return;
  const message = data as Record<string, unknown>;
  if (message.type !== COMMAND_MESSAGE) return;
  const requestId = typeof message.requestId === "string" ? message.requestId : "";
  const fail = (error: string) => reply(host, { type: COMMAND_RESULT_MESSAGE, requestId, ok: false, error });
  if (!requestId.trim() || requestId.length > 256) {
    fail(tr("需要有效 requestId；未执行命令"));
    return;
  }
  const command = typeof message.command === "string" ? message.command : "";
  let args: Record<string, unknown>;
  let signature: string;
  try {
    const input = message.args === undefined ? {} : message.args;
    if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error(tr("args 须为 JSON 对象"));
    args = jsonValue(input) as Record<string, unknown>;
    signature = JSON.stringify({ command, args });
  } catch (error: unknown) {
    fail(error instanceof Error ? error.message : String(error));
    return;
  }
  const existing = requests.get(requestId);
  if (existing) {
    if (existing.signature !== signature) fail(tr("requestId 已用于不同命令；未执行重复请求"));
    else if (existing.response) reply(host, existing.response);
    return;
  }
  if (requests.size >= MAX_REQUESTS) {
    fail(tr("本编辑器请求记录已满；请重新打开编辑器并关联文档"));
    return;
  }
  const entry: { signature: string; response?: Record<string, unknown> } = { signature };
  requests.set(requestId, entry);
  const finish = (outcome: AgentCommandOutcome) => {
    entry.response = {
      type: COMMAND_RESULT_MESSAGE,
      requestId,
      ok: outcome.ok,
      detail: outcome.detail ?? "",
      error: outcome.error ?? "",
      ...(outcome.editorUi ? { editorUi: outcome.editorUi } : {}),
      ...(outcome.documentResult ? { documentResult: outcome.documentResult } : {}),
    };
    reply(host, entry.response);
  };
  const handler = handlers.get(command);
  if (!handler) {
    finish({ ok: false, error: tr("未知命令 \"{0}\"；可用命令：{1}", command, listAgentCommands().join(", ") || tr("（无）")) });
    return;
  }
  void Promise.resolve()
    .then(() => handler(args))
    .then(finish)
    .catch((error: unknown) => {
      finish({ ok: false, error: error instanceof Error ? error.message : String(error) });
    });
}

export function listenForAgentCommands(): () => void {
  if (typeof window === "undefined") return () => undefined;
  if (!listeningWindow) {
    listeningWindow = window;
    listeningWindow.addEventListener("message", onMessage);
  }
  subscriptions += 1;
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    subscriptions -= 1;
    if (subscriptions === 0 && listeningWindow) {
      listeningWindow.removeEventListener("message", onMessage);
      listeningWindow = null;
    }
  };
}
