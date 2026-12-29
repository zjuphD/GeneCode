import { beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error Browser tsconfig excludes Node types; this test runs in Node.
import { webcrypto } from "node:crypto";
import { executeDocumentCommand, validateDocument, type DocumentCommandPorts, type OpenedDocument } from "./documentCommands";
import { exportToGenbank, parseSequenceFile } from "../editor/fileFormats";
import { fingerprintDocument } from "../agent/fingerprint";
import type { SequenceDocument } from "../types";

const original: SequenceDocument = { name: "synthetic-original", sequence: "ACGTACGTACGT", circular: true,
  features: [{ id: "feature-0", name: "marker", type: "misc_feature", start: 2, end: 6, strand: -1, qualifiers: { note: ["preserve", "all"] } }] };
let current: SequenceDocument;
let opened: OpenedDocument[];
let ports: DocumentCommandPorts;
async function inputFile(text: string, path = "/synthetic/input.gb") {
  const bytes = new TextEncoder().encode(text);
  const digest = Array.from(new Uint8Array(await webcrypto.subtle.digest("SHA-256", bytes))).map(v => v.toString(16).padStart(2, "0")).join("");
  return { action: "open", path, contentsBase64: btoa(String.fromCharCode(...bytes)), sourceSha256: digest };
}
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  current = structuredClone(original); opened = [];
  ports = { read: () => current, ready: () => true, open: entries => { opened = entries; current = entries[0]!.doc; }, report: async () => true };
});
describe("safe document lifecycle on real parsers", () => {
  it("duplicates the LIVE document, including all qualifiers, without editing the source", async () => {
    current.features[0]!.qualifiers.extra = ["unsaved-editor-value"];
    const source = current, snapshot = structuredClone(current);
    const result = await executeDocumentCommand({ action: "duplicate", name: "synthetic-copy", baseHash: fingerprintDocument(current) }, ports);
    expect(result.ok).toBe(true); expect(source).toEqual(snapshot);
    expect(current).toEqual({ ...snapshot, name: "synthetic-copy" });
    expect(current.features).not.toBe(source.features); expect(opened[0]!.path).toBeNull(); expect(opened[0]!.dirty).toBe(true);
  });
  it("creates both an empty tab and a complete annotated document", async () => {
    expect((await executeDocumentCommand({ action: "create", name: "empty" }, ports)).ok).toBe(true);
    expect(current.sequence).toBe("");
    expect((await executeDocumentCommand({ action: "create", document: original }, ports)).ok).toBe(true);
    expect(current).toEqual(original);
  });
  it("opens a complete GenBank in a new tab with topology, reverse strand and qualifiers", async () => {
    const source = current;
    expect((await executeDocumentCommand(await inputFile(exportToGenbank(original)), ports)).ok).toBe(true);
    expect(source).toEqual(original); expect(current.sequence).toBe(original.sequence); expect(current.circular).toBe(true);
    expect(current.features[0]).toMatchObject({ name: "marker", start: 2, end: 6, strand: -1, qualifiers: { note: ["preserve", "all"] } });
    expect(opened[0]!.dirty).toBe(false); expect(opened[0]!.path).toBe("/synthetic/input.gb");
  });
  it("opens FASTA with supplied annotations and explicit topology atomically", async () => {
    const input = await inputFile(">synthetic [topology=circular]\nACGTACGTACGT\n", "/synthetic/input.fa");
    expect((await executeDocumentCommand({ ...input, annotations: original.features, circular: true }, ports)).ok).toBe(true);
    expect(current.features).toEqual(original.features); expect(current.circular).toBe(true); expect(opened[0]!.dirty).toBe(true);
  });
  it("multi FASTA creates separate tabs; invalid records or annotations cannot partly import", async () => {
    const input = await inputFile(">first\nACGT\n>second\nTTAA\n", "/synthetic/multi.fasta");
    expect((await executeDocumentCommand(input, ports)).ok).toBe(true);
    expect(opened.map(v => v.doc.name)).toEqual(["first", "second"]); expect(opened.every(v => v.path === null)).toBe(true);
    opened = [];
    await expect(executeDocumentCommand({ ...input, annotations: original.features }, ports)).rejects.toThrow(/单条序列/);
    expect(opened).toEqual([]);
  });
  it("rejects corrupt bytes, stale documents, invalid coordinates and missing strand without mutation", async () => {
    await expect(executeDocumentCommand({ ...await inputFile(exportToGenbank(original)), sourceSha256: "wrong" }, ports)).rejects.toThrow(/校验失败/);
    expect((await executeDocumentCommand({ action: "duplicate", name: "copy", baseHash: "stale" }, ports)).ok).toBe(false);
    expect(() => validateDocument({ ...original, features: [{ ...original.features[0], end: 999 }] })).toThrow(/越界/);
    expect(() => validateDocument({ ...original, features: [{ ...original.features[0], strand: 0 }] })).toThrow(/strand/);
    expect(current).toEqual(original); expect(opened).toEqual([]);
  });
  it("detects an active document change during asynchronous parse and retains it", async () => {
    const input = await inputFile(exportToGenbank(original));
    const pending = executeDocumentCommand(input, ports);
    current = { ...original, name: "newer-user-tab" };
    expect((await pending).ok).toBe(false); expect(opened).toEqual([]); expect(current.name).toBe("newer-user-tab");
  });
  it("exports complete GenBank and SnapGene that parse back with the same annotations", async () => {
    for (const extension of ["gb", "dna"]) {
      const result = await executeDocumentCommand({ action: "export", path: `/synthetic/export.${extension}` }, ports);
      expect(result.ok).toBe(true);
      const bytes = Uint8Array.from(atob(result.documentResult!.exportBase64!), c => c.charCodeAt(0));
      const parsed = await parseSequenceFile(extension === "gb" ? new TextDecoder().decode(bytes) : bytes, `export.${extension}`);
      expect(parsed.sequence).toBe(original.sequence); expect(parsed.circular).toBe(true);
      expect(parsed.features[0]).toMatchObject({ start: 2, end: 6, strand: -1, qualifiers: { note: ["preserve", "all"] } });
    }
    expect(current).toEqual(original); expect(opened).toEqual([]);
  });
  it("requires explicit permission for lossy FASTA export and never calls it saved", async () => {
    await expect(executeDocumentCommand({ action: "export", path: "/synthetic/export.fa" }, ports)).rejects.toThrow(/不保存注释/);
    const result = await executeDocumentCommand({ action: "export", path: "/synthetic/export.fa", allowLossy: true }, ports);
    expect(result.ok).toBe(true); expect(result.detail).toContain("待宿主确认");
  });
  it("blocks all lifecycle actions while another patch is pending", async () => {
    ports.ready = () => false;
    expect((await executeDocumentCommand({ action: "create", name: "copy" }, ports)).ok).toBe(false); expect(opened).toEqual([]);
  });
});
