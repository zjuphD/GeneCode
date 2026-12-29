import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { parsePersistedProjects, parseProjectFile, saveProjects, loadProjects, serializeProjectFile, type PersistedProjects } from "./projectPersistence";
import { saveWorkspace } from "./workspacePersistence";
import { fingerprintDocument } from "../agent/fingerprint";
import type { SequenceDocument } from "../types";

const durable = vi.hoisted(() => ({ records: new Map<string, unknown>() }));
vi.mock("./durablePersistence", () => ({
  readDurable: async (store: string) => durable.records.has(store) ? { id: "current", savedAt: 20, payload: structuredClone(durable.records.get(store)) } : null,
  writeDurable: async (store: string, payload: unknown) => { durable.records.set(store, structuredClone(payload)); },
  clearDurable: async (store: string) => { durable.records.delete(store); },
}));
vi.mock("../components/Sidebar", () => ({ default: () => <div /> }));
vi.mock("../components/Editor", () => ({
  default: ({ doc, isDirty, filePath }: { doc: SequenceDocument | null; isDirty: boolean; filePath: string | null }) => <div data-testid="restored-editor" data-dirty={String(isDirty)} data-path={filePath ?? ""} data-hash={doc ? fingerprintDocument(doc) : ""}>{doc?.sequence}</div>,
}));

const document: SequenceDocument = {
  name: "unsaved synthetic vector", sequence: "ATGGCTTAAGCT", circular: true,
  features: [{ id: "cds1", name: "CDS1", type: "CDS", start: 0, end: 9, strand: 1, qualifiers: { note: ["user-edited annotation"] } }],
};
const sourcePath = "/Volumes/Synthetic/unsaved-vector.dna";
function snapshot(): PersistedProjects {
  return { version: 1, activeId: "edited", projects: [{ id: "edited", name: document.name, doc: structuredClone(document), filePath: sourcePath, isDirty: true, history: [], createdAt: 10, updatedAt: 20 }] };
}
const workspace = () => ({ schemaVersion: 1 as const, version: 1 as const, savedAt: 20, doc: structuredClone(document), filePath: sourcePath, isDirty: true });

beforeEach(() => { vi.stubEnv("MODE", "development"); window.localStorage.clear(); durable.records.clear(); });
afterEach(() => { cleanup(); window.localStorage.clear(); durable.records.clear(); vi.unstubAllEnvs(); });

describe("autosave restart retains unsaved source state", () => {
  it("round trips exact DNA/annotation/history identity, path and dirty from localStorage", () => {
    const before = snapshot();
    expect(saveProjects(before).ok).toBe(true);
    const restored = loadProjects()!;
    expect(restored.projects[0]).toEqual(before.projects[0]);
    expect(fingerprintDocument(restored.projects[0]!.doc)).toBe(fingerprintDocument(document));
  });
  it("does not strip dirty/source when one corrupt project requires salvage fallback", () => {
    const before = snapshot();
    const restored = parsePersistedProjects({ ...before, projects: [...before.projects, { id: "corrupt", doc: null }] })!;
    expect(restored.projects).toEqual(before.projects);
  });
  it("keeps portable imports independent of local paths and saved-source flags", () => {
    const parsed = parseProjectFile(serializeProjectFile(snapshot()));
    expect(parsed.projects[0]?.doc).toEqual(document);
    expect(parsed.projects[0]?.filePath).toBeNull();
    expect(parsed.projects[0]?.isDirty).toBe(false);
  });
  it("actual App rehydrates real workspace/project hooks and stays unsaved across two mounts", async () => {
    expect(saveProjects(snapshot()).ok).toBe(true); expect(saveWorkspace(workspace()).ok).toBe(true);
    const first = render(<App />);
    await waitFor(() => expect(screen.getByTestId("restored-editor").getAttribute("data-dirty")).toBe("true"));
    expect(screen.getAllByText("有改动未写入文件").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("未保存更改")).toBeTruthy();
    expect(screen.getByTestId("restored-editor").getAttribute("data-path")).toBe(sourcePath);
    expect(screen.getByTestId("restored-editor").getAttribute("data-hash")).toBe(fingerprintDocument(document));
    first.unmount();
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("restored-editor").getAttribute("data-dirty")).toBe("true"));
    expect(screen.getAllByText("有改动未写入文件").length).toBeGreaterThan(0);
    expect(loadProjects()?.projects[0]?.doc).toEqual(document);
    expect(loadProjects()?.projects[0]?.filePath).toBe(sourcePath);
    expect(loadProjects()?.projects[0]?.isDirty).toBe(true);
  });
  it("actual App recovers dirty state from async durable mirrors after synchronous caches are missing", async () => {
    durable.records.set("projects", snapshot()); durable.records.set("workspace", workspace());
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("restored-editor").getAttribute("data-dirty")).toBe("true"));
    expect(screen.getAllByText("有改动未写入文件").length).toBeGreaterThan(0);
    expect(screen.getByTestId("restored-editor").getAttribute("data-path")).toBe(sourcePath);
    expect(screen.getByTestId("restored-editor").getAttribute("data-hash")).toBe(fingerprintDocument(document));
    await waitFor(() => expect(loadProjects()?.projects[0]?.isDirty).toBe(true));
  });
});
