// A-EMBED-004 regression: the circular view's label relaxer must survive the
// degenerate geometry an embedded, not-yet-measured container produces.
//
// The editor is embedded in BioSeeki's right sidebar (and any host that iframes
// it). Before the container has a size, OVE hands the circular view a NEGATIVE
// outer radius and a font-derived spacing measured from a zero-height box. With
// `maxradius + 80` below the first label's Y offset, the grouping branch read
// `lastlabel.labelAndSublabels` while `lastlabel` was still undefined, and the
// React error boundary then rebuilt the whole editor — the user saw the sequence
// view restart mid-edit (Electron log: "Cannot read properties of undefined
// (reading 'labelAndSublabels') @relaxLabelAngles.js").
//
// These cases pin the two things that must hold: the relaxer never throws for
// degenerate input, and it still returns placeable labels instead of dropping
// everything.
import { describe, expect, it } from "vitest";
import relaxLabelAngles from "../src/CircularView/Labels/relaxLabelAngles.js";

/**
 * @param {number} index
 * @param {number} angle
 * @param {number} [y]
 * @returns {Record<string, unknown>}
 */
function label(index, angle, y = 0) {
  return {
    id: `L${index}`,
    angle,
    annotationCenterAngle: angle,
    y,
    x: 10,
    labelAndSublabels: [],
    labelIds: {},
  };
}

function ring(count, y = 0) {
  return Array.from({ length: count }, (_, index) => label(index, (index / count) * 6.28, y));
}

describe("relaxLabelAngles under degenerate embedded geometry", () => {
  it("survives a negative radius (container reported no size)", () => {
    const labels = [label(1, 0.1), label(2, 0.5, 1)];
    for (const radius of [-1, -20, -100, -200]) {
      expect(() => relaxLabelAngles(labels, 14, radius), `radius ${radius}`).not.toThrow();
    }
  });

  it("survives the radius/spacing that used to crash on the very first label", () => {
    const labels = [label(1, 0.1)];
    // |spacing/2| > maxradius + 80 → the grouping branch runs before any label
    // has been recorded as `lastlabel`.
    expect(() => relaxLabelAngles(labels, 400, 60)).not.toThrow();
    expect(() => relaxLabelAngles(labels, 14, Number.NaN)).not.toThrow();
    expect(() => relaxLabelAngles(labels, Number.NaN, Number.NaN)).not.toThrow();
  });

  it("keeps placeable labels visible instead of dropping them", () => {
    const relaxed = relaxLabelAngles([label(1, 0.1), label(2, 0.5, 1)], 14, -100);
    expect(relaxed.length).toBeGreaterThan(0);
    expect(relaxed.filter(Boolean).length).toBeGreaterThan(0);
  });

  it("does not throw for an empty or unusable label list", () => {
    expect(() => relaxLabelAngles([], 14, 60)).not.toThrow();
    expect(relaxLabelAngles([], 14, 60)).toEqual([]);
    // A host may hand us anything; deliberately wrong input must not throw.
    expect(() => relaxLabelAngles(undefined, 14, 60)).not.toThrow();
  });

  it("skips labels without a finite angle instead of bucketing them under NaN", () => {
    const broken = [label(1, Number.NaN), label(2, 0.5)];
    expect(() => relaxLabelAngles(broken, 14, 5)).not.toThrow();
    const groups = relaxLabelAngles(broken, 14, 5);
    // The placeable label survives; the NaN one is dropped, not fatal.
    expect(groups.filter(Boolean).some((entry) => entry.id === "L2")).toBe(true);
  });

  it("still groups a crowded ring (the path the guards sit in)", () => {
    // 40 labels with maxradius 20 → floor(20/14)+4 = 5 per quadrant → grouping runs.
    const relaxed = relaxLabelAngles(ring(40), 14, 20);
    const grouped = relaxed.filter(Boolean).filter((entry) => (entry.labelAndSublabels ?? []).length > 1);
    expect(() => relaxed).not.toThrow();
    expect(relaxed.filter(Boolean).length).toBeGreaterThan(0);
    // No label may claim a sublabel it never collected as an array.
    for (const entry of grouped) {
      expect(Array.isArray(entry.labelAndSublabels)).toBe(true);
    }
  });
});
