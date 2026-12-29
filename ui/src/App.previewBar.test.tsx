import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import App from "./App";
import type { SequenceDocument } from "./types";
import type { PatchPreview, SequencePatch } from "./agent/patchTypes";
import { PATCH_EXPIRED_DETAIL, PATCH_EXPIRED_STATUS, PATCH_SUPERSEDED_DETAIL } from "./platform/patchReceipts";

const originalDoc: SequenceDocument = { name: "pUC19", sequence: "A".repeat(2686), circular: true, features: [] };

function makePreview(overrides: Partial<PatchPreview> = {}): PatchPreview {
  return {
    patchId: "p1",
    title: "Insert MCS",
    summary: "Adds bases",
    baseHash: "fnv1a64-v1:orig",
    proposedHash: "fnv1a64-v1:proposed",
    beforeLength: 2686,
    afterLength: 2690,
    operations: [
      { operationId: "op1", kind: "insert", coordinates: "@2686", reason: "加入接头", lengthDelta: 4, position: 2686, afterSequence: "GGTA" },
    ],
    affectedFeatures: [],
    warnings: [],
    errors: [],
    proposedDocument: null,
    ...overrides,
  };
}

interface WorkspaceMock {
  doc: SequenceDocument | null;
  isRestoring: boolean;
  filePath: string | null;
  basename: string | null;
  isDirty: boolean;
  remountKey: number;
  status: string | null;
  statusType: "success" | "error" | null;
  currentHash: string | null;
  pendingPatch: SequencePatch | null;
  pendingPreview: PatchPreview | null;
  revertDocument: SequenceDocument | null;
  selection: null;
  history: never[];
  redoStack: never[];
  saveError: string | null;
  [method: string]: unknown;
}

let mockWorkspace: WorkspaceMock;
let mockBridge: Record<string, unknown> = {};
let editorProps: Record<string, unknown> = {};
const mockNotify = vi.fn();

vi.mock("./platform/agentPatchInbox", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./platform/agentPatchInbox")>();
  return { ...actual, notifyPatchOutcome: (...args: unknown[]) => mockNotify(...args) };
});

vi.mock("./workspace/useWorkspace", () => ({ useWorkspace: () => mockWorkspace }));

// One active project, as on a normal launch. A stable object: App's bootstrap effect reads it on every render.
vi.mock("./workspace/useProject", () => {
  const active = {
    id: "proj-1",
    name: "pUC19",
    doc: { name: "pUC19", sequence: "A".repeat(2686), circular: true, features: [] },
    filePath: null,
    isDirty: false,
    history: [],
    createdAt: 1,
    updatedAt: 1,
  };
  const projectMock = {
    projects: [active],
    activeId: "proj-1",
    activeProject: active,
    isRestoring: false,
    saveError: null,
    createProject: vi.fn(() => active),
    switchProject: vi.fn(),
    renameProject: vi.fn(),
    deleteProject: vi.fn(),
    updateActiveState: vi.fn(),
    getPersistedState: vi.fn(),
    importPersistedState: vi.fn(),
    importDoc: vi.fn(),
    importDocs: vi.fn(),
  };
  return { useProject: () => projectMock };
});

vi.mock("./components/Sidebar", () => ({ default: () => <div data-testid="sidebar" /> }));

// The editor is replaced by a probe: it records the props App passes down and exposes a command bridge.
vi.mock("./components/Editor", () => ({
  default: function MockEditor(props: Record<string, unknown>) {
    editorProps = props;
    const bridgeRef = props.commandBridgeRef as { current: unknown };
    useEffect(() => {
      bridgeRef.current = mockBridge;
    }, [bridgeRef]);
    return <div data-testid="editor" />;
  },
}));

vi.mock("./services/sequenceFiles", () => ({ confirmDiscardChanges: vi.fn() }));
vi.mock("./services/projectFiles", () => ({ openProjectFile: vi.fn(), saveProjectFile: vi.fn() }));
vi.mock("./workspace/projectPersistence", () => ({ parseProjectFile: vi.fn(), serializeProjectFile: vi.fn() }));

function setupWorkspace(): WorkspaceMock {
  mockWorkspace = {
    doc: originalDoc,
    isRestoring: false,
    filePath: null,
    basename: null,
    isDirty: false,
    remountKey: 0,
    status: null,
    statusType: null,
    currentHash: "fnv1a64-v1:orig",
    pendingPatch: null,
    pendingPreview: null,
    revertDocument: null,
    selection: null,
    history: [],
    redoStack: [],
    saveError: null,
    setDoc: vi.fn(),
    setFilePath: vi.fn(),
    setIsDirty: vi.fn(),
    setStatus: vi.fn(),
    remountOve: vi.fn(),
    onOveCommit: vi.fn(),
    onOveError: vi.fn(),
    onFileOpen: vi.fn(),
    onSelectionChange: vi.fn(),
    commitDocument: vi.fn(),
    commitAgentDocument: vi.fn(),
    restoreHistoryEntry: vi.fn(),
    undoDocument: vi.fn(),
    redoDocument: vi.fn(),
    clearHistory: vi.fn(),
    replaceHistory: vi.fn(),
    // A proposal is accepted unless the test marks it `reject`. Accepting it sets the pending patch and preview.
    loadPatchPreview: vi.fn((patch: unknown) => {
      if (typeof patch === "object" && patch !== null && (patch as { reject?: boolean }).reject === true) {
        // A refused proposal leaves its errors on screen, as the real hook does.
        mockWorkspace.pendingPreview = makePreview({ errors: ["操作 1 缺少序列"] });
        return false;
      }
      mockWorkspace.pendingPatch = { id: "p" } as SequencePatch;
      mockWorkspace.pendingPreview = makePreview();
      return true;
    }),
    applyPendingPatch: vi.fn(() => {
      mockWorkspace.pendingPatch = null;
      mockWorkspace.pendingPreview = null;
      return originalDoc;
    }),
    setAgentApplyFailure: vi.fn(),
    rejectPendingPatch: vi.fn(() => {
      mockWorkspace.pendingPatch = null;
      mockWorkspace.pendingPreview = null;
    }),
    revertLastAgentChange: vi.fn(),
  };
  return mockWorkspace;
}

/** Delivers a proposal the way the host does: a window message that the App listener picks up. */
function propose(requestId: string, extra: Record<string, unknown> = {}) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data: { type: "bioseeki:pending-patch", requestId, patch: { id: requestId, ...extra } } }));
  });
}

function outcomes(): string[] {
  return mockNotify.mock.calls.map(([outcome]) => `${(outcome as { requestId: string }).requestId}:${(outcome as { status: string }).status}`);
}

beforeEach(() => {
  mockNotify.mockReset();
  mockBridge = { readCurrentState: vi.fn(() => ({ document: originalDoc, caretPosition: 0 })), previewPatch: vi.fn(() => makePreview()) };
  editorProps = {};
  setupWorkspace();
});

afterEach(cleanup);

describe("editor shell: proposed patch bar and receipts", () => {
  it("does not pass a reveal count down, so every Proposed marker is lit by default", () => {
    mockWorkspace.pendingPreview = makePreview();
    render(<App />);
    expect("patchDiffRevealCount" in editorProps).toBe(false);
    expect((editorProps.patchDiffMarkers as unknown[]).length).toBe(1);
  });

  it("lists each change in the bar with its position and reason", () => {
    mockWorkspace.pendingPreview = makePreview({
      operations: [
        { operationId: "op1", kind: "insert", coordinates: "@2686", reason: "加入接头", lengthDelta: 4, position: 2686, afterSequence: "GGTA" },
        { operationId: "op2", kind: "replace", coordinates: "[10, 13)", reason: "同义替换", lengthDelta: 0, start: 10, end: 13, beforeSequence: "GCT", afterSequence: "GCC" },
      ],
    });
    render(<App />);
    expect(screen.getByLabelText("改动明细")).toBeTruthy();
    expect(screen.getByText("加入接头")).toBeTruthy();
    expect(screen.getByText("11–13")).toBeTruthy();
  });

  it("cancelling sends one rejection, and the expiry check stays quiet", () => {
    render(<App />);
    propose("r1");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(outcomes()).toEqual(["r1:previewed", "r1:rejected"]);
    expect(mockNotify.mock.calls[1]![0].detail).toBe("用户取消");
    expect(mockWorkspace.setStatus).not.toHaveBeenCalledWith(PATCH_EXPIRED_STATUS, "error");
  });

  it("applying through the editor bridge sends one applied, even when the preview clears and the App re-renders mid-apply", async () => {
    let finish: (() => void) | undefined;
    mockBridge = {
      previewPatch: vi.fn(() => ({ errors: [] })),
      readCurrentState: vi.fn(() => ({ document: originalDoc, caretPosition: 0 })),
      applyConfirmedPatch: vi.fn(async () => {
        // The bridge commits the new document, which clears the pending preview while it is still working.
        mockWorkspace.pendingPatch = null;
        mockWorkspace.pendingPreview = null;
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return { ok: true, document: { ...originalDoc, sequence: "A".repeat(2690) } };
      }),
    };
    const { rerender } = render(<App />);
    propose("r2");
    fireEvent.click(screen.getByRole("button", { name: "应用为新版本" }));
    rerender(<App />);
    await act(async () => {
      finish?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(outcomes()).toEqual(["r2:previewed", "r2:applied"]);
    expect(mockWorkspace.setStatus).not.toHaveBeenCalledWith(PATCH_EXPIRED_STATUS, "error");
  });

  it("a preview that ends by itself (manual edit or tab switch) sends one rejection and says so in the status line", () => {
    const { rerender } = render(<App />);
    propose("r3");
    mockWorkspace.pendingPatch = null;
    mockWorkspace.pendingPreview = null;
    rerender(<App />);
    expect(outcomes()).toEqual(["r3:previewed", "r3:rejected"]);
    expect(mockNotify.mock.calls[1]![0]).toMatchObject({ requestId: "r3", status: "rejected", detail: PATCH_EXPIRED_DETAIL });
    expect(mockWorkspace.setStatus).toHaveBeenCalledWith(PATCH_EXPIRED_STATUS, "error");
  });

  it("a newer proposal rejects the one still open as superseded", () => {
    render(<App />);
    propose("old");
    propose("new");
    expect(outcomes()).toEqual(["old:previewed", "old:rejected", "new:previewed"]);
    expect(mockNotify.mock.calls[1]![0].detail).toBe(PATCH_SUPERSEDED_DETAIL);
  });

  it("cancelling a proposal refused on arrival does not send a second rejection", () => {
    const { rerender } = render(<App />);
    propose("bad", { reject: true });
    // The workspace stand-in has no React state to trigger its own re-render.
    rerender(<App />);
    expect(screen.queryByRole("button", { name: "应用为新版本" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(outcomes()).toEqual(["bad:rejected"]);
  });
  it("retains the original live preview through confirmation instead of making a new one", async () => {
    const originalPreview = makePreview();
    const apply = vi.fn(async () => ({ ok: true, document: originalDoc }));
    mockBridge = { readCurrentState: vi.fn(() => ({ document: originalDoc })), previewPatch: vi.fn(() => originalPreview), applyConfirmedPatch: apply };
    render(<App />);
    propose("same-preview");
    expect(mockWorkspace.loadPatchPreview).toHaveBeenCalledWith(expect.anything(), expect.any(Function), originalDoc);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "应用为新版本" })));
    expect(mockBridge.previewPatch).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith(originalPreview);
  });

  it("does not fall back to the workspace when the editor rejects a stale preview", async () => {
    mockBridge = { readCurrentState: vi.fn(() => ({ document: originalDoc })), previewPatch: vi.fn(() => makePreview()), applyConfirmedPatch: vi.fn(async () => ({ ok: false, errors: ["document changed"] })) };
    render(<App />);
    propose("changed-live-document");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "应用为新版本" })));
    expect(mockWorkspace.applyPendingPatch).not.toHaveBeenCalled();
    expect(outcomes()).toEqual(["changed-live-document:previewed", "changed-live-document:rejected"]);
  });

  it("rejects confirmation after the editor instance is replaced", async () => {
    render(<App />);
    propose("old-editor");
    (editorProps.commandBridgeRef as { current: unknown }).current = null;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "应用为新版本" })));
    expect(mockWorkspace.applyPendingPatch).not.toHaveBeenCalled();
    expect(outcomes()).toEqual(["old-editor:previewed", "old-editor:rejected"]);
  });

  it("a late failure from an older confirmation cannot clear a newer proposal", async () => {
    let finish: ((result: { ok: boolean; errors: string[] }) => void) | undefined;
    const apply = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce({ ok: true, document: originalDoc });
    mockBridge = { readCurrentState: vi.fn(() => ({ document: originalDoc })), previewPatch: vi.fn(() => makePreview()), applyConfirmedPatch: apply };
    render(<App />);
    propose("old-in-flight");
    fireEvent.click(screen.getByRole("button", { name: "应用为新版本" }));
    propose("new-proposal");
    await act(async () => { finish?.({ ok: false, errors: ["old preview invalid"] }); await Promise.resolve(); });
    expect(mockWorkspace.setAgentApplyFailure).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "应用为新版本" })));
    expect(outcomes()).toEqual(["old-in-flight:previewed", "new-proposal:previewed", "old-in-flight:rejected", "new-proposal:applied"]);
  });

});
