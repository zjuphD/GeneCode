// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { codexQuote, codexUpdateId, isCodexPanel } from "./codexReference";

const pin = {
  docId: "doc-13579ace02", referenceId: "ref-" + "3".repeat(32),
  baseHash: "fnv1a64-v1:0011223344556677", versionId: "v4-abc123",
  start: 9, end: 22, length: 13, wrapsOrigin: false, stale: false, active: true,
};
const receipt = { "openai/modelContext": { updateId: "test-1" } };
const rpc = vi.hoisted(() => ({
  context: vi.fn(), message: vi.fn(), tool: vi.fn(), current: vi.fn(), caps: vi.fn(),
}));
vi.mock("@modelcontextprotocol/ext-apps", () => ({
  App: class {
    connect = async () => {};
    getHostVersion = () => ({ name: "ChatGPT" });
    getHostContext = rpc.current;
    getHostCapabilities = rpc.caps;
    callServerTool = rpc.tool;
    updateModelContext = rpc.context;
    sendMessage = rpc.message;
  },
}));

describe("Codex native conversation attachment", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    window.__GENECODE_MCP_APP__ = true;
    document.head.insertAdjacentHTML("beforeend", '<meta name="genecode-host" content="codex">');
    rpc.context.mockResolvedValue({ _meta: receipt });
    rpc.caps.mockReturnValue({ message: {}, updateModelContext: { text: {} } });
    rpc.tool.mockImplementation(async ({ name }) => {
      if (name === "app_language") return { structuredContent: { ok: true, preference: "system", system: "zh" } };
      if (name === "app_sync_document") return { structuredContent: { ok: true, docId: pin.docId, baseHash: pin.baseHash } };
      if (name === "app_pin_selection") return { structuredContent: { ok: true, reference: pin } };
      if (name === "app_clear_reference") return { structuredContent: { ok: true } };
      throw Error(name);
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
    vi.restoreAllMocks();
    document.head.querySelector('meta[name="genecode-host"]')?.remove();
    delete window.__GENECODE_MCP_APP__;
  });

  async function setup() {
    const bridge = await import("./mcpAppBridge");
    bridge.registerMcpAppCallbacks({
      loadDocument: () => "tab",
      getCurrent: () => ({
        tabId: "tab", filePath: null,
        doc: { name: "private-file", sequence: "A".repeat(30), circular: false, features: [] },
        selection: { start: pin.start, end: pin.end },
      }),
    });
    expect(await bridge.ensureMcpAppConnected()).toBeTruthy();
    return bridge;
  }

  it("uses an explicit app marker, not the browser or a user agent string", () => {
    expect(isCodexPanel()).toBe(true);
    document.head.querySelector('meta[name="genecode-host"]')?.remove();
    expect(isCodexPanel()).toBe(false);
  });
  it("binds a visible label to the precise quote without embedding document contents", async () => {
    const bridge = await setup();
    expect(bridge.getMcpAppState().canSendMessage).toBe(false);
    expect(rpc.context).not.toHaveBeenCalled();
    const outcome = await bridge.sendSelectionToModelContext();
    expect(outcome.ok).toBe(true);
    expect(rpc.tool.mock.calls.map(([r]) => r.name)).toEqual(["app_language", "app_sync_document", "app_pin_selection"]);
    expect(rpc.tool.mock.calls[0]![0].arguments).toEqual({});
    expect(rpc.tool.mock.calls[2]![0].arguments.selection).toEqual({ start: 9, end: 22, wrapsOrigin: false });
    expect(rpc.context).toHaveBeenCalledTimes(1);
    expect(rpc.context).toHaveBeenCalledWith(codexQuote(pin));
    const block = rpc.context.mock.calls[0]![0].content[0];
    expect(block._meta["openai/title"]).toBe("GeneCode · 13 bp · 10–22");
    expect(block.text).toContain(pin.referenceId);
    expect(block.text).toContain("0-based [9, 22)");
    expect(JSON.stringify(block)).not.toMatch(/private-file|AAAAAAAA/);
    expect(rpc.message).not.toHaveBeenCalled();
    rpc.current.mockReturnValue(receipt);
    await bridge.clearMcpReference();
    expect(rpc.context).toHaveBeenLastCalledWith({ content: [] });
  });
  it("keeps a newer composer attachment when clearing an earlier pin", async () => {
    const bridge = await setup();
    await bridge.sendSelectionToModelContext();
    rpc.current.mockReturnValue({ "openai/modelContext": { updateId: "different" } });
    await bridge.clearMcpReference();
    expect(rpc.context).toHaveBeenCalledTimes(1);
  });
  it.each(["missing-capability", "no-receipt", "disconnected"])("does not report an insertion on %s", async mode => {
    if (mode === "missing-capability") rpc.caps.mockReturnValue({});
    if (mode === "no-receipt") rpc.context.mockResolvedValue({});
    if (mode === "disconnected") rpc.context.mockRejectedValue(new Error("widget is inactive"));
    const bridge = await setup();
    expect((await bridge.sendSelectionToModelContext()).ok).toBe(false);
    expect(bridge.getMcpAppState().reference).toEqual(pin);
    expect(rpc.message).not.toHaveBeenCalled();
  });
  it("rejects malformed receipts and invalid references", () => {
    for (const value of [null, {}, { "openai/modelContext": { updateId: " " } }]) expect(codexUpdateId(value)).toBeNull();
    expect(() => codexQuote({ ...pin, stale: true })).toThrow();
    expect(() => codexQuote({ ...pin, referenceId: "malformed" })).toThrow();
  });
});
