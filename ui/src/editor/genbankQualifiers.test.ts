import { describe, expect, it } from "vitest";
import { exportToGenbank } from "./fileFormats";
import { reflowGenbankQualifiers } from "./genbankQualifiers";

describe("GenBank qualifier interoperability", () => {
  it("preserves a DNA token in a long note using standard continuation-space semantics", () => {
    const note = "synthetic hairpin oligo, AgeI/EcoRI cloned (CCGG...TTTTTG)";
    const text = exportToGenbank({ name: "synthetic", sequence: "ACGT".repeat(30), circular: true,
      features: [{ id: "f", name: "synthetic insert", type: "misc_feature", start: 1, end: 10, strand: 1, qualifiers: { note: [note] } }] });
    // Independent of this app's permissive parser: ordinary GenBank readers
    // join quoted note continuation lines with a single space.
    const encoded = /\/note="([\s\S]*?)"/.exec(text)![1]!;
    expect(encoded.replace(/\r?\n {21}/g, " ")).toBe(note);
    expect(text).toContain("(CCGG...TTTTTG)");
    expect(reflowGenbankQualifiers(text)).toBe(text);
  });

  it("retains long indivisible tokens, multiple spaces, all qualifiers and feature locations", () => {
    const indent = " ".repeat(21), token = "ACGTRYSW".repeat(14);
    const input = ["FEATURES             Location/Qualifiers", "     misc_feature    complement(2..9)",
      `${indent}/note="${token.slice(0, 46)}`, `${indent}${token.slice(46)}"`,
      `${indent}/label="two  spaces"`, "ORIGIN", "        1 acgt", "//"].join("\n");
    const output = reflowGenbankQualifiers(input);
    expect(output).toContain(`${indent}/note="${token}"`);
    expect(output).toContain('/label="two  spaces"');
    expect(output).toContain("complement(2..9)");
    expect(output).toContain("ORIGIN\r\n        1 acgt\r\n//");
  });
});
