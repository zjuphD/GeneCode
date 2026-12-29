import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import OveEditorHost from "./OveEditorHost";
import type { SequenceDocument } from "../types";
import type { OveSequenceData } from "@teselagen/ove";

// 对话写回的 addPrimer / addFeature 走编辑器的命令通道。这里截获注册的处理函数，直接调用它们。
type AgentOutcome = { ok: boolean; detail?: string; error?: string };
type AgentHandler = (args: Record<string, unknown>) => AgentOutcome;
const handlers = vi.hoisted(() => new Map<string, AgentHandler>());

vi.mock("../platform/agentCommandInbox", () => ({
  registerAgentCommand: (name: string, handler: AgentHandler) => {
    handlers.set(name, handler);
    return () => {
      handlers.delete(name);
    };
  },
  listenForAgentCommands: () => () => undefined,
}));

vi.mock("@teselagen/ove", () => ({
  createVectorEditor: () => ({
    updateEditor: vi.fn(),
    getState: vi.fn(),
    getStore: () => ({ getState: vi.fn(), dispatch: vi.fn() }),
    close: vi.fn(),
  }),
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

// TTTT + GGGGATGAAACCCGGG（位置 4..20）+ 尾部
const doc: SequenceDocument = {
  name: "host-primer",
  sequence: "TTTTGGGGATGAAACCCGGGAAAAAAAAAAAAAAAAAAAA",
  circular: false,
  features: [],
};
const oveData = { name: doc.name, sequence: doc.sequence, circular: false, features: [] } as unknown as OveSequenceData;

function mount() {
  const onSaved = vi.fn();
  render(<OveEditorHost doc={doc} oveData={oveData} onSaved={onSaved} onSaveError={vi.fn()} />);
  const handler = (name: string): AgentHandler => {
    const found = handlers.get(name);
    if (!found) throw new Error(`命令 ${name} 没有注册`);
    return found;
  };
  return { onSaved, handler };
}

function lastSavedFeature(onSaved: ReturnType<typeof vi.fn>) {
  const calls = onSaved.mock.calls;
  const saved = calls[calls.length - 1]?.[0] as SequenceDocument | undefined;
  expect(saved).toBeDefined();
  const features = saved!.features;
  return features[features.length - 1]!;
}

describe("OveEditorHost agent commands for primers", () => {
  beforeEach(() => {
    handlers.clear();
  });

  it("addPrimer writes the reviewed primer fields as qualifiers and says which ones it wrote", () => {
    const { onSaved, handler } = mount();
    let outcome: AgentOutcome | undefined;
    act(() => {
      outcome = handler("addPrimer")({
        start: 4,
        end: 20,
        strand: 1,
        sequence: "GGGGATGAAACCCGGG",
        binding_sequence: "ATGAAACCCGGG",
        gc_percent: "58.3",
        tm: "61.2",
        ledger_id: "P-0007",
        note: "fwd",
      });
    });
    expect(outcome).toMatchObject({ ok: true });
    expect(outcome?.detail).toContain("写入：序列、结合核心、GC、Tm、台账编号");
    const primer = lastSavedFeature(onSaved);
    expect(primer.name).toBe("新引物");
    expect(primer.type).toBe("primer_bind");
    expect(primer.qualifiers).toEqual({
      sequence: ["GGGGATGAAACCCGGG"],
      binding_sequence: ["ATGAAACCCGGG"],
      gc_percent: ["58.3"],
      tm: ["61.2"],
      ledger_id: ["P-0007"],
      note: ["fwd"],
    });
  });

  it("addPrimer drops malformed fields and reports only the ones it wrote", () => {
    const { onSaved, handler } = mount();
    let outcome: AgentOutcome | undefined;
    act(() => {
      outcome = handler("addPrimer")({ start: 4, end: 20, strand: 1, sequence: "GGGG-ATGAAACCCGGG", ledger_id: "P-1" });
    });
    expect(outcome).toMatchObject({ ok: true });
    expect(outcome?.detail).not.toContain("写入");
    expect(lastSavedFeature(onSaved).qualifiers).toEqual({});
  });

  it("addFeature never writes primer fields, even when its type is primer_bind", () => {
    const { onSaved, handler } = mount();
    let outcome: AgentOutcome | undefined;
    act(() => {
      outcome = handler("addFeature")({
        start: 4,
        end: 20,
        type: "primer_bind",
        sequence: "GGGGATGAAACCCGGG",
        ledger_id: "P-0007",
        tm: "61.2",
      });
    });
    expect(outcome).toMatchObject({ ok: true });
    expect(outcome?.detail).not.toContain("写入");
    expect(lastSavedFeature(onSaved).qualifiers).toEqual({});
  });
});
