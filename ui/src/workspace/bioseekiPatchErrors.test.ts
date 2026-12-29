import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useWorkspace } from "./useWorkspace";
import { buildSafeExample } from "./safeExample";
import { buildEditorContextReport } from "../platform/editorContextReporter";
import type { SequenceDocument } from "../types";

describe("Bioseeki patch validation receipt", () => {
  it("reports the real engine errors while leaving the synthetic input unchanged", () => {
    const { result } = renderHook(() => useWorkspace());
    const doc = { name: "SYNTHETIC_receipt", sequence: "ATCGATCGATCGATCG", circular: false, features: [] };
    act(() => { result.current.onFileOpen(doc, "/tmp/synthetic-receipt.gb"); });
    const before = result.current.currentHash;
    const patch = buildSafeExample(doc);
    delete (patch.operations[0] as Partial<typeof patch.operations[0]>).reason;
    let errors: readonly string[] = [];
    act(() => { expect(result.current.loadPatchPreview(patch, value => { errors = value; })).toBe(false); });
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join(" ")).toMatch(/reason/);
    expect(result.current.pendingPreview?.errors).toEqual(errors);
    expect(result.current.currentHash).toBe(before);
    expect(result.current.doc?.sequence).toBe(doc.sequence);
    expect(result.current.pendingPatch).toBeNull();
  });
  it("reports a missing document rather than a generic patch failure", () => {
    const { result } = renderHook(() => useWorkspace());
    let errors: readonly string[] = [];
    expect(result.current.loadPatchPreview({}, value => { errors = value; })).toBe(false);
    expect(errors.join(" ")).toMatch(/没有当前文档/);
  });
  it("preserves the actual feature ID for later targeted removal without inventing IDs", () => {
    const doc: SequenceDocument = { name: "SYNTHETIC_feature_id", sequence: "ATCGATCG", circular: false,
      features: [{ id: "actual-synthetic-feature", name: "QA", type: "misc_feature", start: 0, end: 4, strand: 1, qualifiers: {} }] };
    const report = buildEditorContextReport({ document: doc, selection: null });
    const document = report?.currentSequenceDocument as {featureSummary: {id?: string}[]};
    expect(document.featureSummary[0]?.id).toBe("actual-synthetic-feature");
    expect(doc.features[0]?.id).toBe("actual-synthetic-feature");
    const withoutId = {...doc, features: doc.features.map(feature => ({...feature, id: ""}))};
    const missing = buildEditorContextReport({document: withoutId, selection: null});
    expect((missing?.currentSequenceDocument as typeof document).featureSummary[0]?.id).toBeUndefined();
  });
});
