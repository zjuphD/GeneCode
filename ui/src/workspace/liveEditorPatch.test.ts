import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useWorkspace } from "./useWorkspace";
import { createOveCommandBridge } from "../editor/oveCommandBridge";
import { toOveData } from "../editor/adapter";
import { fingerprintDocument } from "../agent/fingerprint";
import type { SequenceDocument } from "../types";
import type { SequencePatch } from "../agent/patchTypes";

const stored: SequenceDocument = { name: "synthetic", sequence: "ACGTACGTACGTACGT", circular: true, features: [] };
const live: SequenceDocument = { ...stored, features: [{ id: "manual", name: "existing note", type: "misc_feature", start: 0, end: 2, strand: 1, qualifiers: { note: ["preserve me"] } }] };
function patchFor(doc: SequenceDocument): SequencePatch {
  return { schemaVersion: 1, id: "annotation", title: "Synthetic annotation", summary: "Annotation only", baseHash: fingerprintDocument(doc), operations: [{ id: "add", kind: "add_feature", reason: "Synthetic regression", feature: { id: "agent", name: "new note", type: "misc_feature", start: 4, end: 8, strand: 1, qualifiers: {} } }] };
}
function setup() {
  const { result } = renderHook(() => useWorkspace());
  act(() => result.current.onFileOpen(structuredClone(stored), "/tmp/synthetic.gb"));
  let current = structuredClone(live);
  let revision = 1;
  const commit = vi.fn(async (doc, context) => {
    result.current.commitAgentDocument(doc, { ...context, editorAlreadySynchronized: true });
    current = doc;
  });
  const bridge = createOveCommandBridge({
    editor: { getState: () => ({ sequenceData: toOveData(current), revision }), updateEditor: vi.fn() },
    getCanonicalDocument: () => current,
    applyCanonicalDocument: commit,
  });
  const snapshot = bridge.readCurrentState();
  const patch = patchFor(snapshot.document);
  const preview = bridge.previewPatch(patch);
  let accepted = false;
  act(() => { accepted = result.current.loadPatchPreview(patch, undefined, snapshot.document); });
  return { result, bridge, preview, accepted, commit, changeLive: () => { current = { ...current, sequence: "T" + current.sequence.slice(1) }; revision += 1; } };
}
beforeEach(() => window.localStorage.clear());
describe("live editor snapshot across reporting, preview and confirmed commit", () => {
  it("accepts the reported snapshot despite a stale workspace copy, preserving every existing feature", async () => {
    const h = setup();
    expect(h.accepted).toBe(true);
    expect(h.result.current.doc).toEqual(stored);
    expect(h.result.current.history).toEqual([]);
    await act(async () => { expect((await h.bridge.applyConfirmedPatch(h.preview)).ok).toBe(true); });
    expect(h.result.current.doc?.sequence).toBe(stored.sequence);
    expect(h.result.current.doc?.features.map(f => f.name)).toEqual(["existing note", "new note"]);
    expect(h.result.current.doc?.features[0]?.qualifiers).toEqual({ note: ["preserve me"] });
    expect(h.result.current.history).toHaveLength(1);
    expect(h.result.current.history[0]?.before.features.map(f => f.name)).toEqual(["existing note"]);
  });
  it("rejects a live edit after preview without writing the old workspace back", async () => {
    const h = setup();
    expect(h.accepted).toBe(true);
    h.changeLive();
    await act(async () => { expect((await h.bridge.applyConfirmedPatch(h.preview)).ok).toBe(false); });
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.result.current.doc).toEqual(stored);
  });
  it("rejects a workspace switch after preview", async () => {
    const h = setup();
    act(() => h.result.current.setDoc({ ...stored, name: "other project" }));
    await act(async () => { expect((await h.bridge.applyConfirmedPatch(h.preview)).ok).toBe(false); });
    expect(h.result.current.doc?.name).toBe("other project");
    expect(h.result.current.doc?.features).toEqual([]);
  });
  it("still rejects a genuinely stale baseHash instead of replacing it", () => {
    const { result } = renderHook(() => useWorkspace());
    act(() => result.current.onFileOpen(structuredClone(stored), "/tmp/synthetic.gb"));
    let ok = true;
    act(() => { ok = result.current.loadPatchPreview(patchFor(stored), undefined, live); });
    expect(ok).toBe(false);
    expect(result.current.doc).toEqual(stored);
  });
});
