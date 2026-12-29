/**
 * File format detection, parsing dispatch, and export for sequence files.
 *
 * Supports GenBank (.gb, .gbk), FASTA (.fasta, .fa, .fna), and SnapGene
 * (.dna) input and output.
 * Extensions are normalized case-insensitively.
 * Unsupported extensions produce an explicit error — never a silent format change.
 */

import { tr } from "../i18n/messages";
import { parseGenBank, parseFasta, parseSnapGene } from "./parser";
import { jsonToGenbank } from "@teselagen/bio-parsers";
import { reflowGenbankQualifiers } from "./genbankQualifiers";
import { exportToSnapGene } from "./snapgeneWriter";
import { getFeatureSegments } from "./featureSegments";
import { parseAb1File } from "./ab1Parser";
import type { SequenceDocument } from "../types";

export { exportToSnapGene };

export type SequenceFileFormat = "genbank" | "fasta" | "snapgene" | "ab1";
export type SequenceFileContents = string | Uint8Array;

const EXTENSION_FORMAT: Record<string, SequenceFileFormat> = {
  gb: "genbank",
  gbk: "genbank",
  genbank: "genbank",
  fasta: "fasta",
  fa: "fasta",
  fna: "fasta",
  fas: "fasta",
  dna: "snapgene",
  ab1: "ab1",
  abi: "ab1",
};

function portableBasename(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  return normalized.slice(normalized.lastIndexOf("/") + 1) || "sequence.dna";
}

/**
 * Detect the sequence file format from a filename extension.
 * Returns null for unsupported or missing extensions.
 */
export function getFormatFromExtension(
  filename: string,
): SequenceFileFormat | null {
  const lastDot = filename.lastIndexOf(".");
  if (lastDot === -1) return null;
  const ext = filename.slice(lastDot + 1).toLowerCase();
  return EXTENSION_FORMAT[ext] ?? null;
}

/**
 * Parse a sequence text file into a canonical SequenceDocument.
 * Dispatches to the appropriate parser based on the filename extension.
 *
 * @throws {Error} for unsupported extensions or parsing failures.
 */
export async function parseSequenceFile(
  contents: SequenceFileContents,
  filename: string,
  onWarnings?: (messages: string[]) => void,
): Promise<SequenceDocument> {
  const format = getFormatFromExtension(filename);
  if (!format) {
    const ext = filename.includes(".")
      ? filename.slice(filename.lastIndexOf("."))
      : tr("无扩展名");
    throw new Error(tr("不支持的文件类型（{0}）。可以打开 GenBank（.gb、.gbk）、FASTA（.fa、.fasta、.fna）、SnapGene（.dna）和测序峰图（.ab1、.abi）。", ext));
  }
  switch (format) {
    case "genbank": {
      if (typeof contents !== "string") {
        throw new Error(tr("GenBank 文件应当以文本方式读取"));
      }
      return parseGenBank(contents, onWarnings);
    }
    case "fasta": {
      if (typeof contents !== "string") {
        throw new Error(tr("FASTA 文件应当以文本方式读取"));
      }
      return parseFasta(contents, onWarnings);
    }
    case "snapgene": {
      if (typeof contents === "string") {
        throw new Error(tr("SnapGene（.dna）文件应当以二进制方式读取"));
      }
      return parseSnapGene(contents, portableBasename(filename));
    }
    case "ab1": {
      if (typeof contents === "string") {
        throw new Error(tr("测序峰图（.ab1）文件应当以二进制方式读取"));
      }
      return parseAb1Document(contents, portableBasename(filename));
    }
  }
}

/**
 * Parse an ABI/Sanger .ab1 trace into a plain sequence document.
 *
 * Import keeps only the called bases (no chromatogram data) so the read
 * opens as an ordinary new document, on par with GenBank/FASTA imports.
 * The read name falls back to the file name when the ABI tag has no name.
 */
async function parseAb1Document(
  bytes: Uint8Array,
  filename: string,
): Promise<SequenceDocument> {
  // ArrayBuffer.isView (not instanceof) so node Buffers from tests and other
  // realms pass the same binary check as browser Uint8Arrays.
  if (!ArrayBuffer.isView(bytes) || bytes.byteLength === 0) {
    throw new Error(tr("测序峰图文件是空的"));
  }
  // Wrap the bytes in a File: the bio-parser's browser path reads through
  // FileReader, which is the reliable route in the Tauri webview and in
  // jsdom tests alike (plain ArrayBuffers are inconsistent across realms).
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const file = new File([buffer], filename, { type: "application/octet-stream" });
  const trace = await parseAb1File(file);
  const fileBase = filename.replace(/\.(ab1|abi)$/i, "").trim();
  return {
    name: fileBase || trace.name || "Sequencing read",
    sequence: trace.sequence,
    circular: false,
    features: [],
  };
}

/**
 * Export a canonical SequenceDocument to GenBank format text.
 *
 * Converts canonical half-open feature coordinates [start, end) to
 * bio-parsers inclusive coordinates [start, end] for export.
 *
 * @throws {Error} if the export fails.
 */
export function exportToGenbank(doc: SequenceDocument): string {
  const features = doc.features.map((f) => {
    // A-BIO-004: a multi-segment feature (join / origin-spanning) is written
    // as a `join(...)` location. bio-parsers expects zero-based inclusive
    // coordinates inside `locations` (same convention as start/end).
    const segments = getFeatureSegments(f, doc.sequence.length);
    const locations =
      segments.length > 1
        ? segments.map((segment) => ({
            start: segment.start,
            end: segment.end - 1,
          }))
        : undefined;
    return {
      type: f.type,
      name: f.name,
      start: f.start,
      end: f.end - 1,
      ...(locations ? { locations } : {}),
      strand: f.strand,
      notes: f.qualifiers,
      color: f.color,
    };
  });

  const result = jsonToGenbank({
    name: doc.name,
    sequence: doc.sequence,
    circular: doc.circular,
    features,
    accession: doc.accession,
    version: doc.version,
  });

  if (!result || typeof result !== "string") {
    throw new Error(tr("GenBank 导出失败"));
  }
  // bio-parsers emits these two headers before column 13. Fixed-column
  // GenBank readers otherwise truncate the accession/version on re-import.
  return reflowGenbankQualifiers(result).replace(/^(ACCESSION|VERSION)[ \t]+([^\r\n]*)/gm,
    (_line, key: string, value: string) => `${key.padEnd(12)}${value}`);
}

/**
 * Export a canonical SequenceDocument to FASTA format text.
 */
export function exportToFasta(doc: SequenceDocument): string {
  // 头里写名称，名称后加拓扑标记 [topology=circular] 或 [topology=linear]（NCBI 常见写法，第一个空格前仍是名称）；
  // 线性也写标记：本 App 导出的线性序列再打开时，不会被当成不含拓扑信息。
  const name = (doc.name || "Untitled Sequence").replace(/[\r\n]+/g, " ");
  const header = `${name} [topology=${doc.circular ? "circular" : "linear"}]`;
  return [`>${header}`, ...(doc.sequence.match(/.{1,80}/g) ?? [])].join("\n");
}

/**
 * Export a canonical SequenceDocument to the format determined by the filename.
 *
 * SnapGene (.dna) exports return binary bytes; GenBank and FASTA return text.
 * ABI (.ab1) is import-only: exporting a read back to a trace is not
 * supported and throws.
 *
 * @throws {Error} for unsupported extensions, ABI export, or export failures.
 */
export function exportSequenceFile(
  doc: SequenceDocument,
  filename: string,
): string | Uint8Array {
  const format = getFormatFromExtension(filename);
  if (!format) {
    const ext = filename.includes(".")
      ? filename.slice(filename.lastIndexOf("."))
      : tr("无扩展名");
    throw new Error(tr("不支持导出这种文件类型（{0}）。可以导出为 GenBank（.gb）、FASTA（.fa）或 SnapGene（.dna）。", ext));
  }
  switch (format) {
    case "genbank":
      return exportToGenbank(doc);
    case "fasta":
      return exportToFasta(doc);
    case "snapgene":
      return exportToSnapGene(doc);
    case "ab1":
      throw new Error(tr("测序峰图（.ab1）只能导入，不能导出"));
  }
}
