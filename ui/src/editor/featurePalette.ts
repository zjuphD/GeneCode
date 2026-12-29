/**
 * Feature colours, defined once.
 *
 * Why a palette module: colours used to be scattered literals (`#4f7fa8` here, a
 * `#ac68cc` fallback in the circular view). Changing the look meant hunting hex
 * codes, and the two places could disagree. Everything that needs a feature colour
 * now reads it from here.
 *
 * Design intent ("publication-grade"): low saturation, distinguishable from each
 * other and in greyscale, with **exactly one** saturated colour — the selection
 * highlight. That is what makes a figure look composed instead of loud: the eye
 * gets one thing to follow. Grayscale separations were checked by eye at ~60% zoom.
 */
export const FEATURE_TYPE_COLORS: Record<string, string> = {
  // Backbone / vector: recedes into the background.
  source: "#8C9EA8",
  // The main act.
  CDS: "#2F6E8E",
  gene: "#2F6E8E",
  promoter: "#B08968",
  regulatory: "#7E6C9B",
  terminator: "#7E6C9B",
  primer_bind: "#6E8B5A",
  // Everything unknown: neutral but not grey, so it still reads as an annotation.
  misc_feature: "#6E8B5A",
};

/** Fallback when a feature's type is unknown and the feature carries no colour. */
export const DEFAULT_FEATURE_COLOR = "#6E8B5A";

/** Strand shading for CDS-style arrows (forward / reverse). */
export const STRAND_COLORS = {
  forward: "#2F6E8E",
  reverse: "#7E6C9B",
} as const;

/** The one saturated colour in the product, reserved for "currently selected". */
export const SELECTION_HIGHLIGHT = "#C1553B";

/** Colour for a feature type, falling back to the neutral annotation colour. */
export function colorForFeatureType(type: string | undefined): string {
  if (type === undefined) return DEFAULT_FEATURE_COLOR;
  return FEATURE_TYPE_COLORS[type] ?? DEFAULT_FEATURE_COLOR;
}
