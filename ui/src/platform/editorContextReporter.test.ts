/**
 * A-EMBED-003: the editor reports what it shows.
 *
 * These pin the mapping (canonical document → wire snapshot) and the quietness
 * rule (nothing is sent while the editor sits still), because a broken reporter
 * fails silently by design — it must never break editing.
 */

import { describe, expect, it, vi, afterEach } from "vitest";
import {
  buildEditorContextReport,
  editorContextSignature,
  reportEditorContext,
  type EditorContextSource,
} from "./editorContextReporter";
import type { SequenceDocument } from "../types";

const document: SequenceDocument = {
  name: "SYNPUC19V",
  sequence: "ATGCGAATTCGGATCCAAATTTGGGCCCAAATTTGGGCCC",
  circular: true,
  features: [
    { id: "f1", name: "Lac-Operon", type: "promoter", start: 10, end: 25, strand: 1 },
    { id: "f2", name: "pBR322", type: "origin", start: 0, end: 10, strand: -1 },
  ],
} as SequenceDocument;

function source(overrides: Partial<EditorContextSource> = {}): EditorContextSource {
  return { document, selection: null, sequenceHash: "fnv1a64-v1:abcd", ...overrides };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("buildEditorContextReport", () => {
  it("maps document, features and the fingerprint onto the wire shape", () => {
    const report = buildEditorContextReport(source(), { filePath: "/tmp/x.gb", isDirty: true })!;
    const doc = report.currentSequenceDocument as Record<string, unknown>;
    expect(doc.name).toBe("SYNPUC19V");
    expect(doc.circular).toBe(true);
    expect(doc.path).toBe("/tmp/x.gb");
    expect(doc.sha256).toBe("fnv1a64-v1:abcd");
    expect(doc.dirty).toBe(true);
    expect(doc.featureSummary).toEqual([
      { id: "f1", name: "Lac-Operon", type: "promoter", start: 10, end: 25, strand: 1 },
      { id: "f2", name: "pBR322", type: "origin", start: 0, end: 10, strand: -1 },
    ]);
    expect(report.currentSelection).toBeUndefined();
  });

  it("reports the selection with zero-based half-open coordinates", () => {
    const report = buildEditorContextReport(
      source({ selection: { start: 10, end: 25, wrapsOrigin: true } as never }),
    )!;
    expect(report.currentSelection).toEqual({ start: 10, end: 25, wrapsOrigin: true });
  });

  it("drops features with unusable coordinates instead of failing", () => {
    const broken = {
      ...document,
      features: [...document.features, { id: "f3", name: "bad", start: 5, end: 5 }],
    } as SequenceDocument;
    const report = buildEditorContextReport(source({ document: broken }))!;
    const doc = report.currentSequenceDocument as Record<string, unknown>;
    expect((doc.featureSummary as Array<{ name: string }>).map((f) => f.name)).toEqual(["Lac-Operon", "pBR322"]);
  });

  it("returns null for an empty document (nothing to report)", () => {
    const empty = { ...document, sequence: "" } as SequenceDocument;
    expect(buildEditorContextReport(source({ document: empty }))).toBeNull();
  });
});

describe("editorContextSignature", () => {
  it("changes when the selection, features, fingerprint or dirty flag change", () => {
    const base = editorContextSignature(buildEditorContextReport(source()));
    const selected = editorContextSignature(
      buildEditorContextReport(source({ selection: { start: 0, end: 4 } as never })),
    );
    const dirty = editorContextSignature(buildEditorContextReport(source(), { isDirty: true }));
    const fewerFeatures = editorContextSignature(
      buildEditorContextReport(source({ document: { ...document, features: [] } as SequenceDocument })),
    );
    expect(new Set([base, selected, dirty, fewerFeatures]).size).toBe(4);
  });

  it("is stable for an unchanged editor", () => {
    expect(editorContextSignature(buildEditorContextReport(source()))).toBe(
      editorContextSignature(buildEditorContextReport(source())),
    );
  });
});

describe("reportEditorContext", () => {
  it("posts to the local route with the injected token when the runtime has a backend", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ kind: "server" }) }).mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { __GENECODE_SERVER__: { token: "fixture" } });
    const sent = await reportEditorContext({ currentSequenceDocument: { sequence: "ACGT" } });
    expect(sent).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]![0]).toBe("./api/runtime");
    expect(String(fetchMock.mock.calls[1]![0])).toBe("./api/editor/context");
    const init = fetchMock.mock.calls[1]![1] as RequestInit;
    expect(init.headers).toMatchObject({ "X-GeneCode-Token": "fixture" });
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ currentSequenceDocument: { sequence: "ACGT" } });
  });
});
