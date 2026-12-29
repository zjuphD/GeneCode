import { describe, expect, it } from "vitest";
import { primerQualifiersFromArgs } from "./primerQualifiers";
import { exportToGenbank, exportToSnapGene } from "./fileFormats";
import { parseGenBank, parseSnapGene } from "./parser";
import type { SequenceDocument } from "../types";

const primerArgs = {
  sequence: "ggggATGAAACCCGGG",
  binding_sequence: "atgaaacccggg",
  gc_percent: "58.3",
  tm: "61.2",
  tm_method: "Estimated from binding core with GeneCode engine",
  ledger_id: "P-0007",
};

// TTTT + 16 bp 引物（位置 4..20）+ 尾部；引物的 qualifiers 与对话写回时 buildAndAdd 写入的一致。
function documentWithPrimer(): SequenceDocument {
  return {
    name: "primer-roundtrip",
    sequence: "TTTTGGGGATGAAACCCGGGAAAAAAAAAAAAAAAAAAAA",
    circular: false,
    features: [
      {
        id: "primer-1",
        name: "新引物",
        type: "primer_bind",
        start: 4,
        end: 20,
        strand: 1,
        qualifiers: { ...primerQualifiersFromArgs(primerArgs).qualifiers, note: ["forward"] },
      },
    ],
  };
}

function expectPrimerQualifiers(feature: { qualifiers: Record<string, string[]> } | undefined): void {
  expect(feature?.qualifiers.sequence).toEqual(["GGGGATGAAACCCGGG"]);
  expect(feature?.qualifiers.binding_sequence).toEqual(["ATGAAACCCGGG"]);
  expect(feature?.qualifiers.gc_percent).toEqual(["58.3"]);
  expect(feature?.qualifiers.tm).toEqual(["61.2"]);
  expect(feature?.qualifiers.tm_method).toEqual([primerArgs.tm_method]);
  expect(feature?.qualifiers.ledger_id).toEqual(["P-0007"]);
  expect(feature?.qualifiers.note).toEqual(["forward"]);
}

describe("primerQualifiersFromArgs", () => {
  it("keeps well-formed values, upper-cases the sequences, and lists what was written", () => {
    const { qualifiers, written } = primerQualifiersFromArgs(primerArgs);
    expect(qualifiers).toEqual({
      sequence: ["GGGGATGAAACCCGGG"],
      binding_sequence: ["ATGAAACCCGGG"],
      gc_percent: ["58.3"],
      tm: ["61.2"],
      tm_method: [primerArgs.tm_method],
      ledger_id: ["P-0007"],
    });
    expect(written).toEqual(["序列", "结合核心", "GC", "Tm", "台账编号"]);
  });

  it("drops each malformed value on its own and never throws", () => {
    const { qualifiers, written } = primerQualifiersFromArgs({
      sequence: "ACGT-ACGTAC",
      binding_sequence: 42,
      gc_percent: "abc",
      tm: "61.256",
      ledger_id: "P-1",
    });
    expect(qualifiers).toEqual({});
    expect(written).toEqual([]);
  });

  it("writes nothing when no primer arguments are given (addFeature passes an empty object)", () => {
    expect(primerQualifiersFromArgs({})).toEqual({ qualifiers: {}, written: [] });
  });
});

describe("primer qualifiers survive the file formats", () => {
  // parser.ts 带上 primersAsFeatures（genecode-primer-repair.mjs），bio-parsers 才不把 primer_bind 挪出 features。
  it("GenBank export and re-import keep every primer qualifier and the note", () => {
    const back = parseGenBank(exportToGenbank(documentWithPrimer()));
    expectPrimerQualifiers(back.features.find((feature) => feature.type === "primer_bind"));
  });

  it("SnapGene .dna export and re-import keep every primer qualifier and the note", async () => {
    const back = await parseSnapGene(exportToSnapGene(documentWithPrimer()));
    expectPrimerQualifiers(back.features.find((feature) => feature.type === "primer_bind"));
  });
});
