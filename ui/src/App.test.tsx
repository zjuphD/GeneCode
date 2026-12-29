import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { useEffect } from "react";
import App from "./App";
import type { SequenceDocument, SequenceSelection } from "./types";
import type { PatchPreview, SequencePatch } from "./agent/patchTypes";
import type { ProjectEntry } from "./workspace/projectPersistence";
import type { DocumentHistoryEntry } from "./workspace/documentHistory";

const originalDoc: SequenceDocument = {
  name: "pUC19",
  sequence: "A".repeat(2686),
  circular: true,
  features: [],
};

const proposedDoc: SequenceDocument = {
  name: "pUC19",
  sequence: "A".repeat(2686) + "GGGG",
  circular: true,
  features: [],
};

function makePreview(overrides: Partial<PatchPreview> = {}): PatchPreview {
  return {
    patchId: "p1",
    title: "Insert MCS",
    summary: "Adds 4 bp",
    baseHash: "fnv1a64-v1:orig",
    proposedHash: "fnv1a64-v1:proposed",
    beforeLength: 2686,
    afterLength: 2690,
    operations: [
      {
        operationId: "op1",
        kind: "insert",
        coordinates: "@2686",
        reason: "add bases",
        lengthDelta: 4,
      },
    ],
    affectedFeatures: [],
    warnings: [],
    errors: [],
    proposedDocument: proposedDoc,
    ...overrides,
  };
}

// Use a direct type alias so the `fn` value binding stays unused-but-typed.
type MockFn = ReturnType<typeof vi.fn>;

/** Strongly-typed workspace mock so handlers compile against real signatures. */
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
  selection: SequenceSelection | null;
  history: DocumentHistoryEntry[];
  redoStack: DocumentHistoryEntry[];
  saveError: string | null;
  setDoc: MockFn;
  setFilePath: MockFn;
  setIsDirty: MockFn;
  setStatus: MockFn;
  remountOve: MockFn;
  onOveCommit: MockFn;
  onOveError: MockFn;
  onFileOpen: MockFn;
  onSelectionChange: MockFn;
  commitDocument: MockFn;
  commitAgentDocument: MockFn;
  restoreHistoryEntry: MockFn;
  undoDocument: MockFn;
  redoDocument: MockFn;
  clearHistory: MockFn;
  replaceHistory: MockFn;
  loadPatchPreview: MockFn;
  applyPendingPatch: MockFn;
  setAgentApplyFailure: MockFn;
  rejectPendingPatch: MockFn;
  revertLastAgentChange: MockFn;
}

interface ProjectMock {
  projects: ProjectEntry[];
  activeId: string | null;
  activeProject: ProjectEntry | null;
  isRestoring: boolean;
  saveError: string | null;
  createProject: MockFn;
  switchProject: MockFn;
  renameProject: MockFn;
  deleteProject: MockFn;
  updateActiveState: MockFn;
  getPersistedState: MockFn;
  importPersistedState: MockFn;
  importDoc: MockFn;
  importDocs: MockFn;
}

let mockWorkspace: WorkspaceMock;
let mockProject: ProjectMock;

vi.mock("./workspace/useWorkspace", () => ({
  useWorkspace: () => mockWorkspace,
}));

vi.mock("./workspace/useProject", () => ({
  useProject: () => mockProject,
}));

vi.mock("./components/Sidebar", () => ({
  default: () => <div data-testid="sidebar" />,
}));

// The editor is the only heavy child; the host passes it a command-bridge ref.
vi.mock("./components/Editor", () => {
  const EditorMock = ({
    commandBridgeRef,
  }: {
    commandBridgeRef: React.MutableRefObject<unknown | null>;
  }) => {
    useEffect(() => {
      commandBridgeRef.current = null;
    }, [commandBridgeRef]);
    return <div data-testid="editor" />;
  };
  return { default: EditorMock };
});

vi.mock("./components/SettingsPanel", () => ({
  SettingsPanel: () => <div data-testid="settings" />,
}));

vi.mock("./services/sequenceFiles", () => ({
  confirmDiscardChanges: vi.fn(),
}));

vi.mock("./services/projectFiles", () => ({
  openProjectFile: vi.fn(),
  saveProjectFile: vi.fn(),
}));

vi.mock("./workspace/projectPersistence", () => ({
  parseProjectFile: vi.fn(),
  serializeProjectFile: vi.fn(),
}));

function makeProjectEntry(name: string, doc: SequenceDocument): ProjectEntry {
  return {
    id: "proj-1",
    name,
    doc,
    filePath: null,
    isDirty: false,
    history: [],
    createdAt: 1,
    updatedAt: 1,
  };
}

function setupWorkspace(overrides: Partial<WorkspaceMock> = {}): WorkspaceMock {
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
    pendingPatch: { id: "p1", baseHash: "fnv1a64-v1:orig" } as SequencePatch,
    pendingPreview: makePreview(),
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
    loadPatchPreview: vi.fn(),
    applyPendingPatch: vi.fn(),
    setAgentApplyFailure: vi.fn(),
    rejectPendingPatch: vi.fn(),
    revertLastAgentChange: vi.fn(),
    ...overrides,
  };
  return mockWorkspace;
}

function setupProject(): ProjectMock {
  const active = makeProjectEntry("pUC19", originalDoc);
  mockProject = {
    projects: [active],
    activeId: "proj-1",
    activeProject: active,
    isRestoring: false,
    saveError: null,
    createProject: vi.fn(
      (
        name: string,
        doc?: SequenceDocument,
        filePath?: string | null,
        isDirty?: boolean,
      ): ProjectEntry => ({
        ...active,
        id: "proj-2",
        name,
        doc: doc ?? active.doc,
        filePath: filePath ?? null,
        isDirty: isDirty ?? false,
        createdAt: 2,
        updatedAt: 2,
      }),
    ),
    switchProject: vi.fn(),
    renameProject: vi.fn(),
    deleteProject: vi.fn(),
    updateActiveState: vi.fn(),
    getPersistedState: vi.fn(),
    importPersistedState: vi.fn(),
    importDoc: vi.fn(),
    importDocs: vi.fn(),
  };
  return mockProject;
}

describe("App workbench shell", () => {
  beforeEach(() => {
    setupProject();
    setupWorkspace();
  });

  it("starts editor-first without any on-demand conversation surface", () => {
    render(<App />);

    expect(screen.getByTestId("editor")).toBeTruthy();
    expect(screen.getByRole("main", { name: "序列工作区" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Agent/ })).toBeNull();
  });

  it("keeps the duplicate sequence library drawer closed by default", () => {
    render(<App />);

    expect(screen.queryByTestId("sidebar")).toBeNull();
    expect(screen.getByRole("navigation", { name: "已打开序列" })).toBeTruthy();
  });

  it("keeps file navigation and commands inside the sequence workbench", () => {
    render(<App />);

    const main = screen.getByRole("main", { name: "序列工作区" });
    expect(main.contains(screen.getByRole("navigation", { name: "已打开序列" }))).toBe(true);
    expect(main.contains(screen.getByRole("region", { name: "序列命令" }))).toBe(true);
    expect(main.contains(screen.getByTestId("editor"))).toBe(true);
  });
});
