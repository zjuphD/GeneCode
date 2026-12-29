import { getFeatureLength, getFeatureSegments } from "./featureSegments";
import type { SequenceFeature } from "../types";

export type OverviewSegment = { start: number; end: number; left: number; width: number; overlaps: SequenceFeature[] };
export type OverviewFeature = { feature: SequenceFeature; lane: 0; segments: OverviewSegment[] };

/** A navigation minimap, not a second full annotation map.
 * Overlaps are projected into one row, prioritizing shorter, more specific annotations.
 * Full-record source metadata stays in allFeatures, never hiding functional annotations.
 * Drawn sub-ranges are only a projection: clicking selects the original, complete feature.
 */
export function layoutFeatureOverview(features: readonly SequenceFeature[], sequenceLength: number): {
  features: OverviewFeature[]; allFeatures: SequenceFeature[]; laneCount: number;
} {
  if (!Number.isFinite(sequenceLength) || sequenceLength <= 0) return { features: [], allFeatures: [], laneCount: 0 };
  const candidates = features.map((feature, order) => {
    const segments = getFeatureSegments(feature, sequenceLength).flatMap((segment) => {
      if (!Number.isFinite(segment.start) || !Number.isFinite(segment.end)) return [];
      const start = Math.max(0, Math.min(sequenceLength, segment.start));
      const end = Math.max(0, Math.min(sequenceLength, segment.end));
      return end > start ? [{ start, end }] : [];
    });
    return { feature, order, segments, length: getFeatureLength(feature, sequenceLength) };
  }).filter(({ segments }) => segments.length > 0);
  const drawable = candidates.filter(({ feature }) => feature.type.toLowerCase() !== "source");
  const points = [...new Set(drawable.flatMap(({ segments }) => segments.flatMap(({ start, end }) => [start, end])))].sort((a, b) => a - b);
  const output = new Map<string, OverviewFeature>();
  for (let index = 0; index + 1 < points.length; index++) {
    const start = points[index]!, end = points[index + 1]!;
    const covering = drawable.filter(({ segments }) => segments.some((segment) => segment.start <= start && segment.end >= end))
      .sort((a, b) => a.length - b.length || a.order - b.order);
    if (!covering.length) continue;
    const primary = covering[0]!.feature;
    const item = output.get(primary.id) ?? { feature: primary, lane: 0 as const, segments: [] };
    const previous = item.segments[item.segments.length - 1];
    const overlaps = covering.map(({ feature }) => feature);
    // Adjacent pieces of the same feature stay one arrow; its chooser retains every overlap.
    if (previous && previous.end === start) {
      previous.end = end;
      previous.width = (end - previous.start) / sequenceLength * 100;
      previous.overlaps = [...new Map([...previous.overlaps, ...overlaps].map((feature) => [feature.id, feature])).values()];
    } else item.segments.push({ start, end, left: start / sequenceLength * 100, width: (end - start) / sequenceLength * 100, overlaps });
    output.set(primary.id, item);
  }
  return { features: [...output.values()], allFeatures: candidates.map(({ feature }) => feature), laneCount: output.size ? 1 : 0 };
}
