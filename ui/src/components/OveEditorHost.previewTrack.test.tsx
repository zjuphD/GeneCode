import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import OveEditorHost from "./OveEditorHost";
import type { SequenceDocument } from "../types";
import type { OveSequenceData } from "@teselagen/ove";

const mockCreateVectorEditor = vi.fn();
const mockUpdateEditor = vi.fn();
const mockGetState = vi.fn();
const mockClose = vi.fn();
const mockStoreGetState = vi.fn();
const mockStoreDispatch = vi.fn();
const mockGetStore = vi.fn();

vi.mock("@teselagen/ove", () => ({
  createVectorEditor: (...args: unknown[]) => mockCreateVectorEditor(...args),
  GeneCodeSequencePanel: () => null,
  setFeatureColorResolver: () => undefined,
  showDialog: vi.fn(),
  actions: {
    createNewDigest: vi.fn(),
    createNewPCR: vi.fn(),
    createNewAlignment: vi.fn(),
    upsertAlignmentRun: vi.fn(),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mockGetStore.mockReturnValue({ getState: mockStoreGetState, dispatch: mockStoreDispatch });
  window.localStorage.clear();
  mockCreateVectorEditor.mockImplementation(() => ({
    updateEditor: mockUpdateEditor,
    getState: mockGetState,
    getStore: mockGetStore,
    close: mockClose,
  }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const makeDoc = (overrides: Partial<SequenceDocument> = {}): SequenceDocument => ({
  name: "test",
  sequence: "A".repeat(100),
  circular: false,
  features: [],
  ...overrides,
});

const makeOveData = (overrides: Partial<OveSequenceData> = {}): OveSequenceData => ({
  name: "test",
  sequence: "A".repeat(100),
  circular: false,
  features: [],
  ...overrides,
});

describe("Proposed track default", () => {
  it("lights every Proposed marker when the host gives no reveal count", () => {
    const doc = makeDoc();
    const { container } = render(
      <OveEditorHost
        doc={doc}
        oveData={makeOveData()}
        onSaved={vi.fn()}
        onSaveError={vi.fn()}
        patchDiffMarkers={[
          { id: "op1", kind: "insert", start: 10, end: 10, label: "插入 +4 bp", reason: "add MCS", lengthDelta: 4 },
          { id: "op2", kind: "delete", start: 60, end: 70, label: "删除 10 bp", reason: "remove linker", lengthDelta: -10 },
        ]}
      />,
    );
    const markers = container.querySelectorAll(".ove-diff-track .ove-validation-track__marker");
    expect(markers).toHaveLength(2);
    for (const marker of markers) {
      expect(marker.className).toContain("ove-diff-track__marker--revealed");
      expect(marker.className).not.toContain("ove-diff-track__marker--ghost");
    }
  });
});
