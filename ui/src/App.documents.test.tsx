import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import App from "./App";
import type { SequenceDocument } from "./types";
import type { OveCommandBridge } from "./editor/oveCommandBridge";
import { fingerprintDocument } from "./agent/fingerprint";
import { saveWorkspace } from "./workspace/workspacePersistence";
import { saveProjects, loadProjects } from "./workspace/projectPersistence";

const handlers = new Map<string, (args: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>>();
const source: SequenceDocument = { name: "synthetic-source", sequence: "ACGTACGT", circular: true, features: [
  { id: "keep", name: "keep", type: "misc_feature", start: 0, end: 4, strand: -1, qualifiers: { note: ["unsaved original"] } }
] };
let liveOverride: SequenceDocument | null = null;
vi.mock("./platform/agentCommandInbox", () => ({
  registerAgentCommand: (name: string, fn: (args: Record<string, unknown>) => Promise<{ ok: boolean }>) => { handlers.set(name, fn); return () => handlers.delete(name); },
  listAgentCommands: () => [...handlers.keys()], listenForAgentCommands: () => () => undefined,
}));
vi.mock("./platform/editorContextReporter", async importOriginal => ({
  ...await importOriginal<typeof import("./platform/editorContextReporter")>(), reportEditorContext: vi.fn(async () => true),
}));
vi.mock("./workspace/durablePersistence", () => ({ readDurable: async () => null, writeDurable: async () => undefined }));
vi.mock("./components/Sidebar", () => ({ default: () => <div /> }));
vi.mock("./components/Editor", () => ({ default: function EditorProbe(props: { doc: SequenceDocument | null; commandBridgeRef: { current: OveCommandBridge | null } }) {
  useEffect(() => {
    if (!props.doc) return;
    const doc = props.doc.name === source.name && liveOverride ? liveOverride : props.doc;
    const bridge = { readCurrentState: () => ({ document: doc, sequenceHash: fingerprintDocument(doc), selection: null, editorUi: null }) } as unknown as OveCommandBridge;
    props.commandBridgeRef.current = bridge;
    return () => { if (props.commandBridgeRef.current === bridge) props.commandBridgeRef.current = null; };
  }, [props.doc, props.commandBridgeRef]);
  return <div data-testid="active-document">{props.doc?.name}</div>;
} }));
beforeEach(() => {
  vi.stubEnv("MODE", "development");
  localStorage.clear(); handlers.clear(); liveOverride = null;
  saveWorkspace({ schemaVersion: 1, version: 1, savedAt: 1, doc: structuredClone(source), filePath: "/synthetic/original.gb", isDirty: true });
  saveProjects({ version: 1, activeId: "original", projects: [{ id: "original", name: source.name, doc: structuredClone(source), filePath: "/synthetic/original.gb", isDirty: true, history: [], createdAt: 1, updatedAt: 1 }] });
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllEnvs(); });
async function command(args: Record<string, unknown>) {
  let pending: Promise<{ ok: boolean; error?: string }>;
  act(() => { pending = handlers.get("document")!(args); });
  let result: { ok: boolean; error?: string } | undefined;
  void pending!.then(value => { result = value; });
  await waitFor(() => expect(result).toBeDefined(), { timeout: 6000 });
  return result!;
}
describe("document commands integrated with the real project/workspace hooks", () => {
  it("keeps the LIVE unsaved source and its path while adding independent copy and empty tabs", async () => {
    liveOverride = structuredClone(source); liveOverride.features[0]!.qualifiers.note!.push("live editor only");
    render(<App />); await screen.findByText(source.name, { selector: '[data-testid="active-document"]' });
    expect((await command({ action: "duplicate", name: "synthetic-copy", baseHash: fingerprintDocument(liveOverride) })).ok).toBe(true);
    let library = loadProjects()!;
    expect(library.projects).toHaveLength(2);
    expect(library.projects[0]!.doc).toEqual(liveOverride); expect(library.projects[0]!.filePath).toBe("/synthetic/original.gb"); expect(library.projects[0]!.isDirty).toBe(true);
    expect(library.projects[1]!.doc.features).toEqual(liveOverride.features); expect(library.projects[1]!.filePath).toBeNull();
    expect((await command({ action: "create", name: "synthetic-empty" })).ok).toBe(true);
    library = loadProjects()!; expect(library.projects).toHaveLength(3); expect(library.projects[2]!.doc.sequence).toBe("");
    expect(library.projects[0]!.doc).toEqual(liveOverride);
  });
  it("opens a complete new document and restores both tabs after remount", async () => {
    render(<App />); await screen.findByText(source.name, { selector: '[data-testid="active-document"]' });
    const doc = { ...structuredClone(source), name: "synthetic-complete", sequence: "TGCATGCA" };
    expect((await command({ action: "create", document: doc })).ok).toBe(true);
    cleanup(); render(<App />);
    await screen.findByText(doc.name, { selector: '[data-testid="active-document"]' });
    const library = loadProjects()!; expect(library.projects).toHaveLength(2); expect(library.projects[0]!.doc).toEqual(source); expect(library.projects[1]!.doc).toEqual(doc);
  });
});
