import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeatureOverview } from "./FeatureOverview";
import type { SequenceFeature } from "../types";

afterEach(cleanup);
const feature = (id: string, start: number, end: number, type = "CDS"): SequenceFeature =>
  ({ id, name: id, start, end, type, strand: -1, qualifiers: {} });

describe("FeatureOverview minimap", () => {
  it("renders one row and selects the complete canonical feature when its visible fragment is clicked", () => {
    const features = [feature("gene", 0, 100), feature("nested", 10, 60)];
    const onSelect = vi.fn();
    const { container } = render(<FeatureOverview features={features} sequenceLength={100} onSelect={onSelect} />);
    expect(container.querySelector(".ove-feature-overview__track")!.getAttribute("data-lanes")).toBe("1");
    expect([...container.querySelectorAll(".ove-feature-overview__feature")].every((bar) => bar.getAttribute("data-lane") === "0")).toBe(true);
    fireEvent.click(screen.getAllByRole("button", { name: "选择 gene（1-100）" })[0]!);
    expect(onSelect).toHaveBeenCalledWith(features[0]);
  });
  it("keyboard focus reveals circular coordinates, length and strand", () => {
    render(<FeatureOverview features={[feature("wrap", 90, 10)]} sequenceLength={100} onSelect={vi.fn()} />);
    const bars = screen.getAllByRole("button", { name: "选择 wrap（91-10）" });
    expect(bars).toHaveLength(2);
    fireEvent.focus(bars[1]!);
    expect(screen.getByRole("tooltip").textContent).toContain("91–100 / 1–10 bp · 20 bp · 反向");
    fireEvent.blur(bars[1]!);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
  it("keeps fully covered and source annotations accessible through the all-features chooser", () => {
    const features = [feature("source", 0, 100, "source"), feature("parent", 0, 100), feature("child", 0, 100)];
    const onSelect = vi.fn();
    render(<FeatureOverview features={features} sequenceLength={100} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "查看全部 3 个特征" }));
    expect(screen.getAllByRole("menuitem")).toHaveLength(3);
    fireEvent.click(screen.getByRole("menuitem", { name: "选择 source（1-100）" }));
    expect(onSelect).toHaveBeenCalledWith(features[0]);
    expect(screen.queryByRole("menu")).toBeNull();
  });
  it("clicking an overlap selects its visible feature and offers the covered feature without adding rows", () => {
    const features = [feature("parent", 0, 100), feature("child", 20, 60)];
    const onSelect = vi.fn();
    render(<FeatureOverview features={features} sequenceLength={100} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "选择 child（21-60）" }));
    expect(onSelect).toHaveBeenLastCalledWith(features[1]);
    expect(screen.getByRole("menu", { name: "重叠特征" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "选择 parent（1-100）" }));
    expect(onSelect).toHaveBeenLastCalledWith(features[0]);
  });
});
