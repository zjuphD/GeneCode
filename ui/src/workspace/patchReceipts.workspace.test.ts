import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useWorkspace } from "./useWorkspace";
import { buildSafeExample } from "./safeExample";
import { usePatchReceiptLedger, PATCH_EXPIRED_DETAIL, PATCH_EXPIRED_STATUS, type PatchReceiptOutcome } from "../platform/patchReceipts";
import type { SequenceDocument } from "../types";

function makeDoc(overrides: Partial<SequenceDocument> = {}): SequenceDocument {
  return { name: "test_seq", sequence: "ATCGATCGATCGATCG", circular: false, features: [], ...overrides };
}

// Mirrors the editor shell: the workspace hook and the receipt ledger share one pending preview.
function setup() {
  const send = vi.fn<(outcome: PatchReceiptOutcome) => void>();
  const { result } = renderHook(() => {
    const ws = useWorkspace();
    const ledger = usePatchReceiptLedger({ pendingPreview: ws.pendingPreview, setStatus: ws.setStatus, send });
    return { ws, ledger };
  });
  // The same steps the App takes when the host proposes a patch.
  const propose = (requestId: string, doc: SequenceDocument) => {
    act(() => {
      result.current.ledger.incoming(requestId);
      const accepted = result.current.ws.loadPatchPreview(buildSafeExample(doc));
      result.current.ledger.send({ requestId, status: accepted ? "previewed" : "rejected", detail: accepted ? "预览已生成，等待用户确认" : "补丁未通过校验" });
    });
  };
  const statuses = () => send.mock.calls.map(([outcome]) => `${outcome.requestId}:${outcome.status}`);
  return { result, send, propose, statuses };
}

function openFile(result: { current: ReturnType<typeof setup>["result"]["current"] }, doc: SequenceDocument) {
  act(() => {
    result.current.ws.onFileOpen(doc, "/tmp/test.gb");
  });
}

describe("patch receipts in the editor shell", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("a manual edit ends the preview with one rejected receipt and a status line", () => {
    const { result, send, propose, statuses } = setup();
    const doc = makeDoc();
    openFile(result, doc);
    propose("r1", doc);
    act(() => {
      result.current.ws.onOveCommit({ ...doc, sequence: "AAAAAAAAAAAAAAAA" });
    });
    expect(result.current.ws.pendingPreview).toBeNull();
    expect(statuses()).toEqual(["r1:previewed", "r1:rejected"]);
    expect(send).toHaveBeenLastCalledWith({ requestId: "r1", status: "rejected", detail: PATCH_EXPIRED_DETAIL, errors: [] });
    expect(result.current.ws.status).toBe(PATCH_EXPIRED_STATUS);
    expect(result.current.ws.statusType).toBe("error");
  });

  it("a tab or project switch (setDoc) sends one rejected receipt", () => {
    const { result, propose, statuses } = setup();
    const doc = makeDoc();
    openFile(result, doc);
    propose("r2", doc);
    act(() => {
      result.current.ws.setDoc(makeDoc({ name: "other" }));
    });
    expect(statuses()).toEqual(["r2:previewed", "r2:rejected"]);
  });

  it("opening a file sends one rejected receipt", () => {
    const { result, propose, statuses } = setup();
    const doc = makeDoc();
    openFile(result, doc);
    propose("r3", doc);
    openFile(result, makeDoc({ name: "opened" }));
    expect(statuses()).toEqual(["r3:previewed", "r3:rejected"]);
  });

  it("undo sends one rejected receipt", () => {
    const { result, propose, statuses } = setup();
    const doc = makeDoc();
    openFile(result, doc);
    act(() => {
      result.current.ws.commitDocument(makeDoc({ sequence: "ATCGATCGATCGATCGGG" }), "Edited sequence", "manual");
    });
    const edited = result.current.ws.doc!;
    propose("r4", edited);
    act(() => {
      result.current.ws.undoDocument();
    });
    expect(result.current.ws.pendingPreview).toBeNull();
    expect(statuses()).toEqual(["r4:previewed", "r4:rejected"]);
  });

  it("redo sends one rejected receipt", () => {
    const { result, propose, statuses } = setup();
    const doc = makeDoc();
    openFile(result, doc);
    act(() => {
      result.current.ws.commitDocument(makeDoc({ sequence: "ATCGATCGATCGATCGGG" }), "Edited sequence", "manual");
    });
    act(() => {
      result.current.ws.undoDocument();
    });
    propose("r5", result.current.ws.doc!);
    act(() => {
      result.current.ws.redoDocument();
    });
    expect(result.current.ws.pendingPreview).toBeNull();
    expect(statuses()).toEqual(["r5:previewed", "r5:rejected"]);
  });

  it("applying a proposal sends only applied, and the status line is left alone", () => {
    const { result, propose, statuses } = setup();
    const doc = makeDoc();
    openFile(result, doc);
    propose("r6", doc);
    act(() => {
      result.current.ledger.claim();
      result.current.ws.applyPendingPatch();
      result.current.ledger.send({ requestId: "r6", status: "applied", detail: "20 bp" });
    });
    expect(result.current.ws.pendingPreview).toBeNull();
    expect(statuses()).toEqual(["r6:previewed", "r6:applied"]);
    expect(result.current.ws.status).not.toBe(PATCH_EXPIRED_STATUS);
  });

  it("cancelling a proposal sends only the cancellation", () => {
    const { result, propose, statuses } = setup();
    const doc = makeDoc();
    openFile(result, doc);
    propose("r7", doc);
    act(() => {
      result.current.ledger.claim();
      result.current.ws.rejectPendingPatch();
      result.current.ledger.send({ requestId: "r7", status: "rejected", detail: "用户取消" });
    });
    expect(statuses()).toEqual(["r7:previewed", "r7:rejected"]);
  });

  it("cancelling an error preview does not repeat the rejection already sent on arrival", () => {
    const { result, send, statuses } = setup();
    openFile(result, makeDoc());
    act(() => {
      result.current.ledger.incoming("bad");
      const accepted = result.current.ws.loadPatchPreview("not a patch");
      result.current.ledger.send({ requestId: "bad", status: accepted ? "previewed" : "rejected", detail: "补丁未通过校验" });
    });
    act(() => {
      result.current.ledger.claim();
      result.current.ws.rejectPendingPatch();
      result.current.ledger.send({ requestId: "bad", status: "rejected", detail: "用户取消" });
    });
    expect(statuses().filter((entry) => entry.startsWith("bad:"))).toEqual(["bad:rejected"]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("a newer proposal rejects the one still open, and only the newer one is expired later", () => {
    const { result, propose, statuses } = setup();
    const doc = makeDoc();
    openFile(result, doc);
    propose("old", doc);
    propose("new", doc);
    expect(statuses()).toEqual(["old:previewed", "old:rejected", "new:previewed"]);
    act(() => {
      result.current.ws.onOveCommit({ ...doc, sequence: "AAAAAAAAAAAAAAAA" });
    });
    expect(statuses()).toEqual(["old:previewed", "old:rejected", "new:previewed", "new:rejected"]);
  });
});
