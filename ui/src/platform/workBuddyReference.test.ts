import { describe, expect, it } from "vitest";
import { isWorkBuddyHost, workBuddyQuote, type PinnedReference } from "./workBuddyReference";

const pin: PinnedReference = {
  docId: "doc-13579ace02", referenceId: "ref-" + "3".repeat(32),
  baseHash: "fnv1a64-v1:0011223344556677", versionId: "v4-abc123",
  start: 9, end: 22, length: 13, wrapsOrigin: false, stale: false, active: true,
};

describe("WorkBuddy native composer", () => {
  it("only targets WorkBuddy", () => {
    expect(isWorkBuddyHost("WorkBuddy")).toBe(true);
    expect(isWorkBuddyHost("WorkBuddy Desktop")).toBe(true);
    expect(isWorkBuddyHost("genecode-companion")).toBe(false);
    expect(isWorkBuddyHost("WorkBuddy-extra")).toBe(false);
  });
  it("keeps the 1-based title and exact 0-based range without raw document contents", () => {
    const input = { ...pin, name: "my-private-file", sequence: "PRIVATE_PAYLOAD" };
    const out = workBuddyQuote(input);
    expect(out.content).toHaveLength(1);
    const text = out.content[0]!.text;
    expect(text.split("\n")[0]).toBe("GeneCode · 13 bp · 10–22");
    expect(text).toContain("0-based [9, 22)");
    expect(text).toContain("reference_id='" + pin.referenceId + "'");
    for (const value of [pin.baseHash, pin.docId, pin.versionId]) expect(text).toContain(value);
    expect(text).not.toMatch(/PRIVATE_PAYLOAD|my-private-file/);
  });
  it("labels wrapped intervals", () => {
    const out = workBuddyQuote({ ...pin, start: 95, end: 8, wrapsOrigin: true });
    expect(out.content[0]!.text).toContain("96–8（跨原点）");
  });
  it.each([{ active: false }, { stale: true }, { length: 14 }, { start: -1 }, { wrapsOrigin: true },
    { versionId: "v9" }, { referenceId: "ref-wrong\ntext" }, { docId: "untrusted name" }])(
    "refuses stale or malformed metadata %o", changes => {
      expect(() => workBuddyQuote({ ...pin, ...changes })).toThrow();
    },
  );
});
