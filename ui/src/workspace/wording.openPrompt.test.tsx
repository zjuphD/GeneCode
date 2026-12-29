import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "../App";
import { loadProjects, saveProjects, serializeProjectFile, type PersistedProjects } from "./projectPersistence";
import { saveWorkspace } from "./workspacePersistence";
import { openProjectFile } from "../services/projectFiles";
import type { SequenceDocument } from "../types";

// Real workspace and project hooks; only the sidebar, the editor, the file dialogs and the confirm are stand-ins.
vi.mock("./durablePersistence", () => ({
  readDurable: async () => null,
  writeDurable: async () => {},
  clearDurable: async () => {},
}));
vi.mock("../components/Sidebar", () => ({
  default: (props: { onOpenProject: () => void }) => (
    <button type="button" onClick={() => props.onOpenProject()}>打开工作区文件</button>
  ),
}));
vi.mock("../components/Editor", () => ({ default: () => <div data-testid="editor" /> }));
vi.mock("../services/projectFiles", () => ({ openProjectFile: vi.fn(), saveProjectFile: vi.fn() }));

const pUC19: SequenceDocument = { name: "pUC19", sequence: "ATGCATGC", circular: true, features: [] };
const cassette: SequenceDocument = { name: "GFP cassette", sequence: "GGGGCCCC", circular: false, features: [] };
const imported: SequenceDocument = { name: "Imported lab", sequence: "TTTTAAAA", circular: false, features: [] };

// Two open tabs: the active one is clean; the second is the background tab whose edits a file open would replace.
function openTabs(backgroundDirty: boolean): PersistedProjects {
  return {
    version: 1,
    activeId: "active",
    projects: [
      { id: "active", name: "pUC19", doc: pUC19, filePath: null, isDirty: false, history: [], createdAt: 1, updatedAt: 2 },
      { id: "other", name: "GFP cassette", doc: cassette, filePath: null, isDirty: backgroundDirty, history: [], createdAt: 1, updatedAt: 3 },
    ],
  };
}

function workspaceFile(contents: PersistedProjects) {
  return { path: "/tmp/lab.genecode.json", contents: serializeProjectFile(contents) };
}

const importedLibrary: PersistedProjects = {
  version: 1,
  activeId: "imp",
  projects: [{ id: "imp", name: "Imported lab", doc: imported, filePath: null, isDirty: false, history: [], createdAt: 5, updatedAt: 5 }],
};

async function chooseWorkspaceFileFromSidebar() {
  fireEvent.click(await screen.findByRole("button", { name: "显示序列文库" }));
  fireEvent.click(screen.getByRole("button", { name: "打开工作区文件" }));
}

beforeEach(() => {
  // Persistence is off under MODE "test"; the project library must really save for the prompt to see the background tab.
  vi.stubEnv("MODE", "development");
  window.localStorage.clear();
  vi.mocked(openProjectFile).mockReset();
  saveWorkspace({ schemaVersion: 1, version: 1, savedAt: 2, doc: pUC19, filePath: null, isDirty: false });
});

afterEach(() => {
  vi.unstubAllEnvs();
  window.localStorage.clear();
});

describe("opening a workspace file replaces every tab, so it asks first (GeneCode 2026-10-22, F9)", () => {
  it("asks in Chinese when a background tab has unsaved edits, and keeps every tab when the user declines", async () => {
    saveProjects(openTabs(true));
    vi.mocked(openProjectFile).mockResolvedValue(workspaceFile(importedLibrary));
    render(<App />);

    await chooseWorkspaceFileFromSidebar();

    expect(await screen.findByText(/替换当前窗口里的全部序列标签/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    expect(screen.queryByText("替换当前工作区")).toBeNull();
    expect(loadProjects()?.projects.map((entry) => entry.name)).toEqual(["pUC19", "GFP cassette"]);
  });

  it("replaces the tabs when the user confirms", async () => {
    saveProjects(openTabs(true));
    vi.mocked(openProjectFile).mockResolvedValue(workspaceFile(importedLibrary));
    render(<App />);

    await chooseWorkspaceFileFromSidebar();
    fireEvent.click(await screen.findByRole("button", { name: "替换并打开" }));
    await waitFor(() => expect(loadProjects()?.projects.map((entry) => entry.name)).toEqual(["Imported lab"]));
  });

  it("does not ask when no tab has unsaved edits", async () => {
    saveProjects(openTabs(false));
    vi.mocked(openProjectFile).mockResolvedValue(workspaceFile(importedLibrary));
    render(<App />);

    await chooseWorkspaceFileFromSidebar();

    await waitFor(() => expect(loadProjects()?.projects.map((entry) => entry.name)).toEqual(["Imported lab"]));
    expect(screen.queryByText("替换当前工作区")).toBeNull();
  });
});
