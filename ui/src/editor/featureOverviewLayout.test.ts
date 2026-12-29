import { describe, expect, it } from "vitest";
import { layoutFeatureOverview } from "./featureOverviewLayout";
import type { SequenceFeature } from "../types";

const feature = (id: string, start: number, end: number, extra: Partial<SequenceFeature> = {}): SequenceFeature =>
  ({ id, name: id, start, end, type: "CDS", strand: 1, qualifiers: {}, ...extra });

describe("single-row feature minimap", () => {
  it("keeps a single row, prioritizes specific annotations, and retains every feature", () => {
    const result = layoutFeatureOverview([feature("vector", 0, 1000, { type: "source" }), feature("gene", 0, 400), feature("promoter", 0, 200), feature("later", 500, 900)], 1000);
    expect(result.laneCount).toBe(1);
    expect(result.allFeatures).toHaveLength(4);
    expect(result.features.map(({ feature }) => feature.id)).toEqual(["promoter", "gene", "later"]);
    expect(result.features[0]!.segments[0]!.overlaps.map(({ id }) => id)).toEqual(["promoter", "gene"]);
    expect(result.features[1]!.segments.map(({ start, end }) => [start, end])).toEqual([[200, 400]]);
    expect(result.features[1]!.feature.start).toBe(0);
  });
  it("adjacent features stay separate; identical ranges remain selectable in the overlap list", () => {
    const result = layoutFeatureOverview([feature("a", 0, 50), feature("b", 50, 100), feature("same", 0, 50)], 100);
    expect(result.laneCount).toBe(1);
    expect(result.features).toHaveLength(2);
    expect(result.features[0]!.segments[0]!.overlaps.map(({ id }) => id)).toEqual(["a", "same"]);
  });
  it("preserves both origin-spanning pieces and their canonical click target", () => {
    const result = layoutFeatureOverview([feature("wrap", 90, 10), feature("middle", 30, 70)], 100);
    const wrap = result.features.find(({ feature }) => feature.id === "wrap")!;
    expect(result.laneCount).toBe(1);
    expect(wrap.segments.map(({ left, width }) => [left, width])).toEqual([[0, 10], [90, 10]]);
    expect([wrap.feature.start, wrap.feature.end]).toEqual([90, 10]);
  });
  it("preserves explicit joined segments, input order, coordinates and qualifiers without mutation", () => {
    const source = [feature("joined", 0, 80, { segments: [{ start: 0, end: 20 }, { start: 60, end: 80 }] }), feature("gap", 25, 50)];
    const before = JSON.stringify(source);
    const result = layoutFeatureOverview(source, 100);
    expect(JSON.stringify(source)).toBe(before);
    expect(result.features[0]!.feature).toBe(source[0]);
    expect(result.features[0]!.segments.map(({ start, end }) => [start, end])).toEqual([[0, 20], [60, 80]]);
  });
  it("never inflates or displaces tiny annotations at the sequence boundary", () => {
    const result = layoutFeatureOverview([feature("tiny", 200, 201), feature("last", 999, 1000)], 1000);
    expect(result.features[0]!.segments[0]!.left).toBe(20);
    expect(result.features[0]!.segments[0]!.width).toBeCloseTo(.1);
    const last = result.features[1]!.segments[0]!;
    expect(last.left).toBeCloseTo(99.9);
    expect(last.left + last.width).toBeCloseTo(100);
  });
  it("empty sequences and invalid segments never create phantom features", () => {
    expect(layoutFeatureOverview([feature("a", 0, 10)], 0)).toEqual({ features: [], allFeatures: [], laneCount: 0 });
    expect(layoutFeatureOverview([feature("empty", 10, 10), feature("bad", NaN, 50)], 100).allFeatures).toEqual([]);
  });
  it("dense overlapping/circular annotations remain one row, without losing their complete records", () => {
    const source = Array.from({ length: 80 }, (_, index) => feature(String(index), (index * 37) % 1000, (index * 37 + 185) % 1000));
    const result = layoutFeatureOverview(source, 1000);
    expect(result.laneCount).toBe(1);
    expect(new Set(result.allFeatures.map(({ id }) => id)).size).toBe(80);
    const bars = result.features.flatMap(({ segments }) => segments);
    for (const a of bars) for (const b of bars) {
      if (a === b) continue;
      expect(Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)).toBeLessThanOrEqual(1e-8);
    }
  });
});
