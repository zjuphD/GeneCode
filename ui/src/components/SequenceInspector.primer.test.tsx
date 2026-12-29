import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { SequenceDocument, SequenceFeature, SequenceSelection } from "../types";
import { SequenceInspector } from "./SequenceInspector";

const doc: SequenceDocument = {
  name: "Insert",
  sequence: "ATGAAACCCGGG",
  circular: false,
  features: [],
};

const selection: SequenceSelection = {
  start: 0,
  end: 6,
  length: 6,
  wrapsOrigin: false,
  sequence: "ATGAAA",
};

const callbacks = {
  onUpdateFeature: vi.fn(),
  onDeleteFeature: vi.fn(),
  onAddFeature: vi.fn(),
  onExtractSelection: vi.fn(),
};

describe("SequenceInspector primer details written from the conversation", () => {
  it("shows the experiment-log ledger number next to the sequence, binding core and GC", () => {
    const feature: SequenceFeature = {
      id: "primer-7",
      name: "新引物",
      type: "primer_bind",
      start: 0,
      end: 6,
      strand: 1,
      qualifiers: {
        sequence: ["GGGGATGAAA"],
        binding_sequence: ["ATGAAA"],
        gc_percent: ["50.0"],
        ledger_id: ["P-0007"],
      },
    };
    render(<SequenceInspector doc={doc} selection={selection} feature={feature} {...callbacks} />);

    expect(screen.getByText("台账编号")).toBeDefined();
    expect(screen.getByText("P-0007")).toBeDefined();
    expect(screen.getByText("GGGGATGAAA")).toBeDefined();
    expect(screen.getByText("50.0%")).toBeDefined();
  });
});
