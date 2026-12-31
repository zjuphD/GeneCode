import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseSequenceFile } from "../editor/fileFormats";
import { openProjectFile } from "./projectFiles";
import { chooseSequenceFile, readSequenceFile } from "./sequenceFiles";

function picker() {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("Missing file input");
  return input;
}

describe("MCP App file chooser event ordering", () => {
  beforeEach(() => {
    window.__GENECODE_MCP_APP__ = true;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete window.__GENECODE_MCP_APP__;
    document.querySelectorAll('input[type="file"]').forEach((input) => input.remove());
  });

  it("reads the actual binary fixture when change arrives long after focus returns", async () => {
    const bytes = readFileSync(resolve(process.cwd(), "tests/fixtures/snapgene-fwd-feature-circular.dna"));
    const file = new File([Uint8Array.from(bytes)], "选区.DNA");
    vi.useFakeTimers();
    const pending = chooseSequenceFile();
    await Promise.resolve();
    const input = picker();
    expect(input.accept).toContain(".dna");
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(2000);
    expect(input.isConnected).toBe(true);
    vi.useRealTimers();
    Object.defineProperty(input, "files", { value: [file] });
    input.dispatchEvent(new Event("change"));
    expect(await pending).toBe(file.name);
    expect(input.isConnected).toBe(false);
    const data = await readSequenceFile(file.name);
    expect(data).toEqual(Uint8Array.from(bytes));
    const doc = await parseSequenceFile(data, file.name);
    expect(doc.sequence.length).toBe(1280);
    expect(doc.circular).toBe(true);
    expect(doc.features[0]).toMatchObject({ name: "fwdFeature", start: 299, end: 400 });
  });

  it("handles native cancellation, empty changes and a second attempt without keeping stale inputs", async () => {
    const pending = chooseSequenceFile();
    await Promise.resolve();
    const input = picker();
    input.dispatchEvent(new Event("cancel"));
    expect(input.isConnected).toBe(false);
    expect(await pending).toBeNull();
    const second = chooseSequenceFile();
    await Promise.resolve();
    picker().dispatchEvent(new Event("change"));
    expect(await second).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it("retires an abandoned picker when a host omits cancel and the user opens another", async () => {
    const previous = chooseSequenceFile();
    await Promise.resolve();
    const abandoned = picker();
    const project = openProjectFile();
    expect(abandoned.isConnected).toBe(false);
    expect(await previous).toBeNull();
    expect(picker().accept).toContain(".genecode.json");
    picker().dispatchEvent(new Event("cancel"));
    expect(await project).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });
});
