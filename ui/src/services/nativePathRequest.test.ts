import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestNativeFilePath } from "./nativePathRequest";
import { chooseServerSequencePath } from "./serverFiles";

vi.mock("../platform/runtime", () => ({ serverApiToken: () => null, serverTrustedRoots: () => ["/trusted"] }));

type Handler = (event: MessageEvent) => void;
let handlers: Set<Handler>;
let host: { postMessage: ReturnType<typeof vi.fn> };
let fakeWindow: { parent: unknown; setTimeout: typeof window.setTimeout; clearTimeout: typeof window.clearTimeout; addEventListener: ReturnType<typeof vi.fn>; removeEventListener: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.useFakeTimers();
  handlers = new Set();
  host = { postMessage: vi.fn() };
  fakeWindow = {
    parent: host,
    setTimeout: globalThis.setTimeout as typeof window.setTimeout,
    clearTimeout: globalThis.clearTimeout as typeof window.clearTimeout,
    addEventListener: vi.fn((_type: string, handler: Handler) => handlers.add(handler)),
    removeEventListener: vi.fn((_type: string, handler: Handler) => handlers.delete(handler)),
  };
  vi.stubGlobal("window", fakeWindow);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function latestRequest(): { requestId: string; mode: string; defaultName?: string } {
  return host.postMessage.mock.calls[host.postMessage.mock.calls.length - 1]![0];
}

function send(data: unknown, source: unknown = host): void {
  for (const handler of [...handlers]) handler({ data, source } as MessageEvent);
}

function result(extra: Record<string, unknown> = {}): void {
  send({ type: "genecode:path-result", requestId: latestRequest().requestId, available: true, path: "/external/chosen.dna", ...extra });
}

describe("native file picker handshake", () => {
  it("host acknowledgment cancels the availability timeout while the human chooses for over 12 seconds", async () => {
    const pending = requestNativeFilePath("save", "new.dna");
    expect(latestRequest()).toMatchObject({ mode: "save", defaultName: "new.dna" });
    expect(host.postMessage.mock.calls[0]![1]).toBe("*");
    await vi.advanceTimersByTimeAsync(11_999);
    send({ type: "genecode:path-pending", requestId: latestRequest().requestId });
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(handlers.size).toBe(1);
    result();
    await expect(pending).resolves.toBe("/external/chosen.dna");
    expect(handlers.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("an absent host still permits fallback at 12 seconds and ignores a late result", async () => {
    const pending = requestNativeFilePath("open");
    await vi.advanceTimersByTimeAsync(12_000);
    await expect(pending).resolves.toBeUndefined();
    expect(handlers.size).toBe(0);
    result();
    await expect(pending).resolves.toBeUndefined();
  });

  it.each(["source", "requestId"])("a pending acknowledgment with the wrong %s does not disable fallback", async (wrong) => {
    const pending = requestNativeFilePath("open");
    send({ type: "genecode:path-pending", requestId: wrong === "requestId" ? "unrelated" : latestRequest().requestId }, wrong === "source" ? {} : host);
    await vi.advanceTimersByTimeAsync(12_000);
    await expect(pending).resolves.toBeUndefined();
    expect(handlers.size).toBe(0);
  });

  it("rejects sibling-frame and unrelated request results, then accepts the actual parent result", async () => {
    const pending = requestNativeFilePath("open");
    const requestId = latestRequest().requestId;
    send({ type: "genecode:path-result", requestId, available: true, path: "/wrong-source.dna" }, {});
    send({ type: "genecode:path-result", requestId: "old-request", available: true, path: "/wrong-request.dna" });
    expect(handlers.size).toBe(1);
    result();
    await expect(pending).resolves.toBe("/external/chosen.dna");
  });

  it("native cancel returns null to the actual picker caller without opening the web picker", async () => {
    const createElement = vi.fn(() => { throw new Error("web picker must not open"); });
    vi.stubGlobal("document", { createElement });
    const pending = chooseServerSequencePath();
    send({ type: "genecode:path-pending", requestId: latestRequest().requestId });
    await vi.advanceTimersByTimeAsync(60_000);
    result({ path: null });
    await expect(pending).resolves.toBeNull();
    expect(createElement).not.toHaveBeenCalled();
    expect(handlers.size).toBe(0);
  });

  it("failed grant/API raises its error to the actual picker caller instead of fallback or cancel", async () => {
    const createElement = vi.fn(() => { throw new Error("web picker must not open"); });
    vi.stubGlobal("document", { createElement });
    const pending = chooseServerSequencePath();
    const rejected = expect(pending).rejects.toThrow("selected file grant failed");
    result({ path: null, error: "selected file grant failed" });
    await rejected;
    expect(createElement).not.toHaveBeenCalled();
    expect(handlers.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("an explicitly unavailable host returns undefined immediately for web fallback", async () => {
    const pending = requestNativeFilePath("save");
    result({ available: false, path: null });
    await expect(pending).resolves.toBeUndefined();
    expect(handlers.size).toBe(0);
  });

  it("a result from an expired request cannot settle a newer picker", async () => {
    const old = requestNativeFilePath("open");
    const oldRequest = latestRequest().requestId;
    await vi.advanceTimersByTimeAsync(12_000);
    await expect(old).resolves.toBeUndefined();
    const next = requestNativeFilePath("open");
    send({ type: "genecode:path-result", requestId: oldRequest, available: true, path: "/late-old.dna" });
    expect(handlers.size).toBe(1);
    result({ path: "/new-request.dna" });
    await expect(next).resolves.toBe("/new-request.dna");
  });

  it("acknowledgment during synchronous host dispatch still stops the timer", async () => {
    host.postMessage.mockImplementation((message: { requestId: string }) => send({ type: "genecode:path-pending", requestId: message.requestId }));
    const pending = requestNativeFilePath("open");
    await vi.advanceTimersByTimeAsync(60_000);
    result();
    await expect(pending).resolves.toBe("/external/chosen.dna");
  });

  it("malformed messages cannot acknowledge availability", async () => {
    const pending = requestNativeFilePath("open");
    for (const data of [null, "not-object", { type: "unknown", requestId: latestRequest().requestId }]) send(data);
    await vi.advanceTimersByTimeAsync(12_000);
    await expect(pending).resolves.toBeUndefined();
  });

  it("an available host with an invalid result rejects instead of implying cancellation", async () => {
    const pending = requestNativeFilePath("open");
    const rejected = expect(pending).rejects.toThrow("无效结果");
    result({ path: undefined });
    await rejected;
    expect(handlers.size).toBe(0);
  });

  it("host dispatch errors are surfaced and clean up the listener and timer", async () => {
    host.postMessage.mockImplementation(() => { throw new Error("host gone"); });
    await expect(requestNativeFilePath("open")).rejects.toThrow("host gone");
    expect(handlers.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("standalone pages and absent window have no native host to wait for", async () => {
    fakeWindow.parent = fakeWindow;
    await expect(requestNativeFilePath("open")).resolves.toBeUndefined();
    expect(host.postMessage).not.toHaveBeenCalled();
    vi.stubGlobal("window", undefined);
    await expect(requestNativeFilePath("save")).resolves.toBeUndefined();
  });
});
