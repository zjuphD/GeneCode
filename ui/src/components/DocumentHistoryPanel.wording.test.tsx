import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { SequenceDocument } from "../types";
import { createDocumentHistoryEntry } from "../workspace/documentHistory";
import { DocumentHistoryPanel } from "./DocumentHistoryPanel";

const before: SequenceDocument = {
  name: "Vector",
  sequence: "AAAA",
  circular: false,
  features: [],
};

describe("DocumentHistoryPanel wording (F12)", () => {
  it("shows a stored English label in Chinese without changing the entry", () => {
    const entry = createDocumentHistoryEntry(before, { ...before, sequence: "AAAAAA" }, "Edited sequence", "manual", 1)!;
    render(<DocumentHistoryPanel history={[entry]} onRestore={vi.fn()} onClear={vi.fn()} />);
    expect(screen.getByText("手动编辑序列")).toBeDefined();
    expect(screen.queryByText("Edited sequence")).toBeNull();
    expect(entry.label).toBe("Edited sequence");
  });

  it("maps a stored annotation label and counts annotations in Chinese", () => {
    const after = { ...before, features: [{ id: "f1", name: "GFP", type: "CDS", start: 0, end: 3, strand: 1 as const, qualifiers: {} }] };
    const entry = createDocumentHistoryEntry(before, after, "Added annotation “GFP”", "annotation", 1)!;
    render(<DocumentHistoryPanel history={[entry]} onRestore={vi.fn()} onClear={vi.fn()} />);
    expect(screen.getByText("添加注释「GFP」")).toBeDefined();
    expect(screen.getByText("+1 个注释")).toBeDefined();
    expect(screen.queryByText(/annotations/)).toBeNull();
  });
});
