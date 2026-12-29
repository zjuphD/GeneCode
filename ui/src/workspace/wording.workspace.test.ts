import { beforeEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useWorkspace } from "./useWorkspace";
import { createDocumentHistoryEntry } from "./documentHistory";
import { buildSafeExample } from "./safeExample";
import type { SequenceDocument } from "../types";

function makeDoc(overrides: Partial<SequenceDocument> = {}): SequenceDocument {
  return { name: "test_seq", sequence: "ATCGATCGATCGATCG", circular: false, features: [], ...overrides };
}

function setup() {
  const { result } = renderHook(() => useWorkspace());
  return result;
}

describe("workspace wording and the undo guard (GeneCode 2026-10-22, F12 and A9)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("labels a manual edit in Chinese and confirms it in Chinese", () => {
    const result = setup();
    act(() => result.current.onFileOpen(makeDoc(), "/tmp/test.gb"));
    act(() => result.current.onOveCommit(makeDoc({ sequence: "AAAAAAAAAAAAAAAA" })));
    expect(result.current.history[result.current.history.length - 1]?.label).toBe("手动编辑序列");
    expect(result.current.status).toBe("已记录这次编辑");
    expect(result.current.statusType).toBe("success");
  });

  it("names a restore in Chinese and says which version came back", () => {
    const result = setup();
    act(() => result.current.onFileOpen(makeDoc(), "/tmp/test.gb"));
    act(() => { result.current.commitDocument(makeDoc({ name: "renamed" }), "重命名序列", "manual"); });
    const entryId = result.current.history[0]!.id;
    act(() => { result.current.restoreHistoryEntry(entryId, "before"); });
    const restored = result.current.history[result.current.history.length - 1]?.label;
    expect(restored).toBe("恢复为「重命名序列」之前的版本");
    expect(result.current.status).toBe("已恢复到所选的历史版本");
  });

  it("shows undo and redo with the Chinese name even for an older English label", () => {
    const result = setup();
    act(() => result.current.onFileOpen(makeDoc(), "/tmp/test.gb"));
    act(() => { result.current.commitDocument(makeDoc({ name: "renamed" }), "Edited sequence", "manual"); });
    act(() => { result.current.undoDocument(); });
    expect(result.current.status).toBe("已撤销「手动编辑序列」");
    act(() => { result.current.redoDocument(); });
    expect(result.current.status).toBe("已重做「手动编辑序列」");
  });

  it("refuses to undo a timeline that no longer matches the document, and says so", () => {
    const result = setup();
    const before = makeDoc();
    const after = makeDoc({ sequence: "AAAAAAAAAAAAAAAA" });
    const entry = createDocumentHistoryEntry(before, after, "手动编辑序列", "manual")!;
    act(() => result.current.onFileOpen(makeDoc({ sequence: "CCCCCCCCCCCCCCCC" }), "/tmp/test.gb"));
    act(() => result.current.replaceHistory([entry]));
    let undone: SequenceDocument | null = before;
    act(() => { undone = result.current.undoDocument(); });
    expect(undone).toBeNull();
    expect(result.current.doc?.sequence).toBe("CCCCCCCCCCCCCCCC");
    expect(result.current.status).toBe("无法撤销：历史记录与当前序列对不上");
    expect(result.current.statusType).toBe("error");
  });

  it("says a cancelled proposal in Chinese", () => {
    const result = setup();
    act(() => result.current.onFileOpen(makeDoc(), "/tmp/test.gb"));
    act(() => { result.current.loadPatchPreview(buildSafeExample(makeDoc())); });
    act(() => result.current.rejectPendingPatch());
    expect(result.current.status).toBe("补丁已取消");
    expect(result.current.pendingPreview).toBeNull();
  });

  it("titles an invalid proposal in Chinese", () => {
    const result = setup();
    act(() => result.current.onFileOpen(makeDoc(), "/tmp/test.gb"));
    act(() => { result.current.loadPatchPreview("not an object"); });
    expect(result.current.pendingPreview?.title).toBe("补丁无效");
    expect(result.current.pendingPreview?.summary).toBe("补丁内容不是有效的对象");
  });

  it("clears history with a Chinese status", () => {
    const result = setup();
    act(() => result.current.onFileOpen(makeDoc(), "/tmp/test.gb"));
    act(() => result.current.clearHistory());
    expect(result.current.status).toBe("已清空历史记录");
  });
});
