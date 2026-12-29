import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Inbox = typeof import("./agentCommandInbox");
let inbox: Inbox;
let surface: Window;
let parent: { postMessage: ReturnType<typeof vi.fn> };
let listeners: Set<EventListenerOrEventListenerObject>;

function send(requestId: unknown, command = "addPrimer", args: unknown = {}, source: unknown = parent): void {
  const event = { source, data: { type: "bioseeki:command", requestId, command, ...(args === undefined ? {} : { args }) } } as MessageEvent;
  for (const listener of [...listeners]) {
    if (typeof listener === "function") listener(event);
    else listener.handleEvent(event);
  }
}

const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  vi.resetModules();
  listeners = new Set();
  parent = { postMessage: vi.fn() };
  surface = {
    parent,
    addEventListener: vi.fn((type: string, callback: EventListenerOrEventListenerObject) => { if (type === "message") listeners.add(callback); }),
    removeEventListener: vi.fn((type: string, callback: EventListenerOrEventListenerObject) => { if (type === "message") listeners.delete(callback); }),
  } as unknown as Window;
  vi.stubGlobal("window", surface);
  inbox = await import("./agentCommandInbox");
});

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("shared command inbox execution boundary", () => {
  it("app and editor subscriptions execute a single request exactly once", async () => {
    const mutate = vi.fn(() => ({ ok: true, detail: "one synthetic annotation" }));
    inbox.registerAgentCommand("addPrimer", mutate);
    inbox.listenForAgentCommands(); inbox.listenForAgentCommands();
    expect(listeners.size).toBe(1);
    send("qa-single", "addPrimer", { name: "QA_CONT_F", start: 10, end: 28, strand: 1 }); await settled();
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(parent.postMessage).toHaveBeenCalledTimes(1);
    expect(parent.postMessage.mock.calls[0]?.[0]).toMatchObject({ requestId: "qa-single", ok: true });
  });

  it("pending re-deliveries reserve request identity synchronously", async () => {
    let finish!: (value: { ok: boolean }) => void;
    const mutate = vi.fn(() => new Promise<{ ok: boolean }>((resolve) => { finish = resolve; }));
    inbox.registerAgentCommand("addPrimer", mutate); inbox.listenForAgentCommands();
    send("pending"); send("pending"); await settled(); send("pending");
    expect(mutate).toHaveBeenCalledTimes(1); expect(parent.postMessage).not.toHaveBeenCalled();
    finish({ ok: true }); await settled();
    expect(parent.postMessage).toHaveBeenCalledTimes(1);
  });

  it("completed replay returns the same receipt without another mutation", async () => {
    const mutate = vi.fn(() => ({ ok: true, detail: "done" }));
    inbox.registerAgentCommand("addPrimer", mutate); inbox.listenForAgentCommands();
    send("done"); await settled(); send("done"); await settled();
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(parent.postMessage.mock.calls[1]?.[0]).toEqual(parent.postMessage.mock.calls[0]?.[0]);
  });

  it("different request identities execute separate successive commands", async () => {
    const mutate = vi.fn((args: Record<string, unknown>) => ({ ok: true, detail: String(args.name) }));
    inbox.registerAgentCommand("addPrimer", mutate); inbox.listenForAgentCommands();
    send("forward"); send("reverse", "addPrimer", { name: "QA_CONT_R", start: 100, end: 118, strand: -1 }); await settled();
    expect(mutate).toHaveBeenCalledTimes(2);
    expect(mutate.mock.calls[1]?.[0]).toEqual({ name: "QA_CONT_R", start: 100, end: 118, strand: -1 });
  });

  it("rejects a reused request identity with changed arguments or command", async () => {
    const mutate = vi.fn(() => ({ ok: true }));
    inbox.registerAgentCommand("addPrimer", mutate); inbox.registerAgentCommand("undo", mutate); inbox.listenForAgentCommands();
    send("collision"); await settled();
    send("collision", "addPrimer", { name: "different", start: 10, end: 28 });
    send("collision", "undo", {}); await settled();
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(parent.postMessage.mock.calls.slice(1).every((call) => call[0].ok === false)).toBe(true);
  });

  it("treats JSON object key order as the same request", async () => {
    const mutate = vi.fn(() => ({ ok: true }));
    inbox.registerAgentCommand("addPrimer", mutate); inbox.listenForAgentCommands();
    send("ordered", "addPrimer", { start: 10, end: 28 }); await settled();
    send("ordered", "addPrimer", { end: 28, start: 10 }); await settled();
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(parent.postMessage.mock.calls[1]?.[0].ok).toBe(true);
  });

  it("one idempotent disposer leaves the other subscriber active", async () => {
    const mutate = vi.fn(() => ({ ok: true })); inbox.registerAgentCommand("addPrimer", mutate);
    const stopApp = inbox.listenForAgentCommands(), stopEditor = inbox.listenForAgentCommands();
    stopEditor(); stopEditor(); expect(listeners.size).toBe(1);
    send("still-subscribed"); await settled(); expect(mutate).toHaveBeenCalledTimes(1);
    stopApp(); expect(listeners.size).toBe(0);
    send("no-subscriber"); await settled(); expect(mutate).toHaveBeenCalledTimes(1);
  });

  it("effect unmount/remount retains a completed request identity", async () => {
    const mutate = vi.fn(() => ({ ok: true })); inbox.registerAgentCommand("addPrimer", mutate);
    const stop = inbox.listenForAgentCommands(); send("remount"); await settled(); stop();
    inbox.listenForAgentCommands(); send("remount"); await settled();
    expect(mutate).toHaveBeenCalledTimes(1); expect(listeners.size).toBe(1);
  });

  it("effect churn cannot repeat an already running async command", async () => {
    let finish!: (value: { ok: boolean }) => void;
    const mutate = vi.fn(() => new Promise<{ ok: boolean }>((resolve) => { finish = resolve; }));
    inbox.registerAgentCommand("addPrimer", mutate);
    const stop = inbox.listenForAgentCommands(); send("pending-remount"); await settled(); stop();
    inbox.listenForAgentCommands(); send("pending-remount"); finish({ ok: true }); await settled();
    expect(mutate).toHaveBeenCalledTimes(1); expect(parent.postMessage).toHaveBeenCalledTimes(1);
  });

  it("handler cleanup never removes a newer registration", async () => {
    const old = vi.fn(() => ({ ok: true })), fresh = vi.fn(() => ({ ok: true }));
    const disposeOld = inbox.registerAgentCommand("addPrimer", old), disposeFresh = inbox.registerAgentCommand("addPrimer", fresh);
    disposeOld(); inbox.listenForAgentCommands(); send("fresh-handler"); await settled();
    expect(old).not.toHaveBeenCalled(); expect(fresh).toHaveBeenCalledTimes(1);
    disposeFresh(); send("removed-handler"); await settled();
    expect(parent.postMessage.mock.calls[parent.postMessage.mock.calls.length - 1]?.[0].ok).toBe(false);
  });

  it("unknown commands are terminal for their requestId even after later registration", async () => {
    inbox.listenForAgentCommands(); send("unknown", "future", {}); await settled();
    const handler = vi.fn(() => ({ ok: true })); inbox.registerAgentCommand("future", handler);
    send("unknown", "future", {}); await settled(); expect(handler).not.toHaveBeenCalled();
    send("known-new", "future", {}); await settled(); expect(handler).toHaveBeenCalledTimes(1);
  });

  it("a failed command replay returns failure without retrying a partial mutation", async () => {
    const mutate = vi.fn(() => { throw new Error("after partial mutation"); });
    inbox.registerAgentCommand("addPrimer", mutate); inbox.listenForAgentCommands();
    send("failed"); await settled(); send("failed"); await settled();
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(parent.postMessage.mock.calls[1]?.[0]).toMatchObject({ ok: false, error: "after partial mutation" });
  });

  it("ignores foreign, sibling and self window messages", async () => {
    const mutate = vi.fn(() => ({ ok: true })); inbox.registerAgentCommand("addPrimer", mutate); inbox.listenForAgentCommands();
    send("foreign", "addPrimer", {}, {}); send("self", "addPrimer", {}, surface); await settled();
    expect(mutate).not.toHaveBeenCalled(); expect(parent.postMessage).not.toHaveBeenCalled();
  });

  it("rejects missing legacy identity and malformed arguments; no command executes", async () => {
    const mutate = vi.fn(() => ({ ok: true })); inbox.registerAgentCommand("addPrimer", mutate); inbox.listenForAgentCommands();
    for (const requestId of [undefined, "", "  ", 4]) send(requestId);
    for (const [id, args] of [["array", []], ["null", null], ["number", 4], ["infinity", { start: Infinity }]]) send(id, "addPrimer", args);
    await settled(); expect(mutate).not.toHaveBeenCalled();
    expect(parent.postMessage.mock.calls.every((call) => call[0].ok === false)).toBe(true);
  });

  it("existing parameter-free commands remain compatible", async () => {
    const handler = vi.fn(() => ({ ok: true })); inbox.registerAgentCommand("commands", handler); inbox.listenForAgentCommands();
    send("no-args", "commands", undefined); await settled(); expect(handler).toHaveBeenCalledWith({});
  });

  it("does not accept command messages in a standalone top-level window", async () => {
    (surface as unknown as { parent: Window }).parent = surface;
    const mutate = vi.fn(() => ({ ok: true })); inbox.registerAgentCommand("addPrimer", mutate); inbox.listenForAgentCommands();
    send("top", "addPrimer", {}, surface); await settled(); expect(mutate).not.toHaveBeenCalled();
  });

  it("fails closed at ledger capacity instead of forgetting old mutations", async () => {
    const mutate = vi.fn(() => ({ ok: true })); inbox.registerAgentCommand("addPrimer", mutate); inbox.listenForAgentCommands();
    for (let i = 0; i < 4096; i += 1) send(`bounded-${i}`);
    await settled(); send("over-capacity"); send("bounded-0"); await settled();
    expect(mutate).toHaveBeenCalledTimes(4096);
    expect(parent.postMessage.mock.calls[parent.postMessage.mock.calls.length - 2]?.[0]).toMatchObject({ requestId: "over-capacity", ok: false });
    expect(parent.postMessage.mock.calls[parent.postMessage.mock.calls.length - 1]?.[0]).toMatchObject({ requestId: "bounded-0", ok: true });
  });
});
