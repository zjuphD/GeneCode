/**
 * Sequence parser boundary.
 *
 * Converts GenBank, FASTA, or SnapGene input into the canonical
 * SequenceDocument model.
 * Uses @teselagen/bio-parsers for the actual parsing, then maps the result
 * into our canonical types. Fails visibly on invalid input.
 *
 * bio-parsers returns: [{ parsedSequence: { name, sequence, circular, features, ... }, success, messages }]
 * GenBank features use zero-based inclusive coordinates [start, end].
 * Canonical model uses zero-based half-open [start, end).
 * Conversion: canonical end = parser end + 1
 */

import { tr } from "../i18n/messages";
import {
  genbankToJson,
  fastaToJson,
  snapgeneToJson,
} from "@teselagen/bio-parsers";
import { segmentsFromInclusive } from "./featureSegments";
import type { SequenceDocument, SequenceFeature } from "../types";

/**
 * Validate and convert a parser feature to canonical form.
 * Throws if the feature has an invalid range — never silently discards.
 *
 * A-BIO-004: an origin-spanning circular location (GenBank `join(91..100,1..10)`
 * arrives from bio-parsers as inclusive `{start: 90, end: 9}`) is no longer
 * rejected — it becomes a canonical `segments` feature with start > end.
 * A `locations` array (explicit join pieces) is honored when present.
 */
export function convertFeature(
  f: { type?: string; name?: string; start: number; end: number; strand?: number; color?: string; notes?: Record<string, string[]>; locations?: Array<{ start: number; end: number }> },
  index: number,
  sequenceLength: number,
  circular = true,
): SequenceFeature {
  const label = f.name ?? f.type ?? `feature_${index}`;

  // Validate: start/end must be finite integers
  if (!Number.isInteger(f.start) || !Number.isInteger(f.end)) {
    throw new Error(
      tr("注释「{0}」的起点和终点必须是整数", label),
    );
  }
  // Validate: start must not be negative
  if (f.start < 0) {
    throw new Error(
      tr("注释「{0}」的起点（{1}）不能是负数", label, f.start),
    );
  }
  // A joined / origin-spanning location (inclusive end before start) is only
  // legal on a circular molecule. Linear records keep the strict check.
  const wraps = f.end < f.start;
  if (wraps && !circular) {
    throw new Error(
      tr("注释「{0}」的终点（{1}）在线性序列上早于起点（{2}）", label, f.end, f.start),
    );
  }
  // Validate: start must be inside the sequence
  if (f.start >= sequenceLength) {
    throw new Error(
      tr("注释「{0}」的起点（{1}）超出了序列长度（{2}）", label, f.start, sequenceLength),
    );
  }
  // Validate: inclusive end must be inside the sequence
  if (f.end >= sequenceLength) {
    throw new Error(
      tr("注释「{0}」的终点（{1}）超出了序列长度（{2}）", label, f.end, sequenceLength),
    );
  }

  // bio-parsers features use zero-based inclusive [start, end].
  // Canonical model uses zero-based half-open [start, end).
  // Conversion: canonical end = inclusive end + 1
  const start = f.start;
  const end = f.end + 1;

  // A-BIO-004: explicit join pieces (when the parser provides them) take
  // precedence; otherwise a wrapping inclusive range becomes the two canonical
  // segments [{start, seqLen}, {0, end}].
  const explicitSegments = segmentsFromInclusive(f.locations ?? [], sequenceLength);
  const segments =
    explicitSegments ??
    (wraps
      ? [{ start, end: sequenceLength }, { start: 0, end }]
      : undefined);

  // Derive name from notes or type
  const name =
    f.name ??
    f.notes?.note?.[0] ??
    f.notes?.gene?.[0] ??
    f.type ??
    `feature_${index}`;

  return {
    id: `feature-${index}`,
    name: name.substring(0, 100),
    type: f.type ?? "misc_feature",
    start,
    end,
    strand: f.strand === -1 ? -1 : 1,
    qualifiers: f.notes ?? {},
    color: f.color,
    ...(segments ? { segments } : {}),
  };
}

/**
 * bio-parsers 遇到越界注释时不报错，而是把坐标调整到序列内，并把说明放在 messages 里（success 仍为 true）。
 * 这里译成用户能看懂的一句中文；认不出的原文保留。
 */
export function describeGenBankWarning(message: string): string {
  const adjusted = /Invalid feature (start|end):\s*(\d+) detected for (.+?) and set to (\d+)/.exec(message);
  if (adjusted) {
    const side = adjusted[1] === "start" ? tr("起点") : tr("终点");
    return tr("注释「{0}」的{1}（{2}）超出序列范围，已调整为 {3}", adjusted[3], side, adjusted[2], adjusted[4]);
  }
  return message;
}

/**
 * Parse a GenBank text string into a canonical SequenceDocument.
 *
 * @throws {Error} if the parser fails or returns empty/invalid data.
 */
export function parseGenBank(text: string, onWarnings?: (messages: string[]) => void): SequenceDocument {
  if (!text || text.trim().length === 0) {
    throw new Error(tr("GenBank 文件是空的"));
  }

  const results = genbankToJson(text, { primersAsFeatures: true });

  if (!results || results.length === 0) {
    throw new Error(tr("无法从 GenBank 文件里读出序列"));
  }

  const result = results[0];

  if (!result) {
    throw new Error(tr("GenBank 文件的解析结果是空的"));
  }

  if (!result.success) {
    const msgs = result.messages?.join("; ") ?? tr("未知原因");
    throw new Error(tr("GenBank 解析失败：{0}", msgs));
  }

  const ps = result.parsedSequence;

  if (!ps) {
    throw new Error(tr("GenBank 文件里没有可用的序列"));
  }

  if (!ps.sequence || ps.sequence.length === 0) {
    throw new Error(
      tr("GenBank 记录「{0}」里没有序列数据", ps.name ?? tr("未命名")),
    );
  }

  const sequenceLength = ps.sequence.length;
  if (result.messages && result.messages.length > 0) {
    onWarnings?.(result.messages.map(describeGenBankWarning));
  }

  const features: SequenceFeature[] = [];
  const circular = ps.circular ?? false;
  for (let i = 0; i < (ps.features ?? []).length; i++) {
    const f = (ps.features ?? [])[i]!;
    features.push(convertFeature(f, i, sequenceLength, circular));
  }

  return {
    name: ps.name ?? tr("未命名"),
    sequence: ps.sequence.toUpperCase(),
    circular: ps.circular ?? false,
    features,
    accession: ps.accession,
    version: ps.version,
  };
}

/**
 * 旧版导出把拓扑写在 FASTA 头里（`>name||1000|circular`）。环状现在写作名称后的 ` [topology=circular]`（NCBI 常见写法），两种都认。
 * 没有任何标记时返回 null；调用方按线性处理并提示用户。
 */
export function fastaTopology(text: string): "circular" | "linear" | null {
  const header = /^[ \t]*>[^\r\n]*/m.exec(text)?.[0] ?? "";
  if (/\|circular\s*$/i.test(header) || /\btopology\s*=\s*circular\b/i.test(header)) return "circular";
  if (/\|linear\s*$/i.test(header) || /\btopology\s*=\s*linear\b/i.test(header)) return "linear";
  return null;
}

/**
 * Parse a single-record FASTA text string into a canonical SequenceDocument.
 *
 * Rejects empty input, multi-record FASTA, and parsing failures with clear errors.
 * FASTA sequences carry no annotations; circularity is read from the header marker (default linear).
 *
 * @throws {Error} if the parser fails, returns no data, or contains multiple records.
 */
export function parseFasta(text: string, onWarnings?: (messages: string[]) => void): SequenceDocument {
  if (!text || text.trim().length === 0) {
    throw new Error(tr("FASTA 文件是空的"));
  }

  const results = fastaToJson(text);

  if (!results || results.length === 0) {
    throw new Error(tr("无法从 FASTA 文件里读出序列"));
  }

  if (results.length > 1) {
    throw new Error(
      tr("这个 FASTA 文件里有多条序列。这里一次只能打开一条；多条序列请用「导入记录」。"),
    );
  }

  const result = results[0];

  if (!result) {
    throw new Error(tr("FASTA 文件的解析结果是空的"));
  }

  if (!result.success) {
    const msgs = result.messages?.join("; ") ?? tr("未知原因");
    throw new Error(tr("FASTA 解析失败：{0}", msgs));
  }

  const ps = result.parsedSequence;

  if (!ps) {
    throw new Error(tr("FASTA 文件里没有可用的序列"));
  }

  if (!ps.sequence || ps.sequence.length === 0) {
    throw new Error(
      tr("FASTA 记录「{0}」里没有序列数据", ps.name ?? tr("未命名")),
    );
  }

  const topology = fastaTopology(text);
  if (topology === null) onWarnings?.([tr("FASTA 不含拓扑信息，已按线性导入")]);
  return {
    name: (ps.name ?? tr("未命名")).replace(/\s*\[topology\s*=\s*(?:circular|linear)\]\s*$/i, "") || tr("未命名"),
    sequence: ps.sequence.toUpperCase(),
    circular: topology === "circular",
    features: [],
  };
}

/**
 * Parse a SnapGene binary document into the canonical sequence model.
 *
 * SnapGene files are binary, so the parser receives bytes rather than text.
 * The installed bio-parser runs through FileReader in the Tauri webview.
 *
 * @throws {Error} if the file is empty, invalid, or contains no sequence.
 */
/**
 * Decode the five XML entities escaped by the SnapGene writer.
 */
function decodeXmlEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * Locate the features XML block (type 10) inside a SnapGene binary file.
 *
 * The block layout mirrors the writer: a header ending after "SnapGene" plus
 * three u16 fields, then repeated `type | u32be size | payload` blocks. The
 * vendored bio-parsers reader already parses feature coordinates but drops
 * qualifiers, so the binary is scanned again here for the qualifier payload.
 */
function extractSnapGeneFeaturesXml(bytes: Uint8Array): string | null {
  const magic = new TextEncoder().encode("SnapGene");
  let headerEnd = -1;
  outer: for (let i = 0; i + magic.length <= bytes.length; i++) {
    for (let j = 0; j < magic.length; j++) {
      if (bytes[i + j] !== magic[j]) continue outer;
    }
    headerEnd = i + magic.length + 6; // "SnapGene" + u16 isDna + u16 exportVersion + u16 importVersion
    break;
  }
  if (headerEnd < 0) return null;
  let offset = headerEnd;
  while (offset + 5 <= bytes.length) {
    const type = bytes[offset]!;
    // Unsigned u32 big-endian read (multiplication, not bit shifts — the
    // latter are signed 32-bit and would go negative for large blocks).
    const size =
      bytes[offset + 1]! * 0x1000000 +
      bytes[offset + 2]! * 0x10000 +
      bytes[offset + 3]! * 0x100 +
      bytes[offset + 4]!;
    offset += 5;
    if (offset + size > bytes.length) return null;
    if (type === 10) {
      return new TextDecoder().decode(bytes.slice(offset, offset + size));
    }
    offset += size;
  }
  return null;
}

/**
 * Parse `<Q name=".."><V>..</V></Q>` qualifier blocks out of one feature's
 * XML body, grouping repeated values under the same name (A-BIO-001).
 */
function parseSnapGeneQualifiers(xml: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  // Matches both `<Q name=".."><V>..</V></Q>` and self-closing `<Q name=".."/>`.
  const qRe = /<Q\s+name="([^"]*)"[^>]*?(\/>|>([\s\S]*?)<\/Q>)/g;
  let m: RegExpExecArray | null;
  while ((m = qRe.exec(xml)) !== null) {
    const name = decodeXmlEntities(m[1]!);
    if (!name) continue;
    const values: string[] = [];
    if (m[3] !== undefined) {
      const vRe = /<V>([\s\S]*?)<\/V>/g;
      let v: RegExpExecArray | null;
      while ((v = vRe.exec(m[3])) !== null) {
        values.push(decodeXmlEntities(v[1]!));
      }
    }
    out[name] = [...(out[name] ?? []), ...values];
  }
  return out;
}

/**
 * Align per-feature qualifier maps with the feature order in the XML.
 */
function parsePerFeatureQualifiers(xml: string): Array<Record<string, string[]>> {
  const result: Array<Record<string, string[]>> = [];
  const featRe = /<Feature\b[^>]*>([\s\S]*?)<\/Feature>/g;
  let m: RegExpExecArray | null;
  while ((m = featRe.exec(xml)) !== null) {
    result.push(parseSnapGeneQualifiers(m[1]!));
  }
  return result;
}

export async function parseSnapGene(
  bytes: Uint8Array,
  filename = "sequence.dna",
): Promise<SequenceDocument> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    throw new Error(tr("SnapGene 文件是空的"));
  }

  const binary = Uint8Array.from(bytes).buffer;
  const file = new Blob([binary], { type: "application/octet-stream" });
  const results = await snapgeneToJson(file, { fileName: filename });

  if (!results || results.length === 0) {
    throw new Error(tr("无法从 SnapGene 文件里读出序列"));
  }

  const result = results[0];
  if (!result) {
    throw new Error(tr("SnapGene 文件的解析结果是空的"));
  }
  if (!result.success) {
    const msgs = result.messages?.join("; ") ?? tr("未知原因");
    throw new Error(tr("SnapGene 解析失败：{0}", msgs));
  }

  const ps = result.parsedSequence;
  if (!ps) {
    throw new Error(tr("SnapGene 文件里没有可用的序列"));
  }
  if (!ps.sequence || ps.sequence.length === 0) {
    throw new Error(
      tr("SnapGene 记录「{0}」里没有序列数据", ps.name ?? tr("未命名")),
    );
  }

  const sequenceLength = ps.sequence.length;
  // bio-parsers drops feature qualifiers; re-extract them from the binary's
  // features XML block so .dna round-trips preserve gene/translation/note/….
  const featuresXml = extractSnapGeneFeaturesXml(bytes);
  const perFeatureQualifiers = featuresXml
    ? parsePerFeatureQualifiers(featuresXml)
    : [];
  const features: SequenceFeature[] = [];
  const circular = ps.circular ?? false;
  for (let i = 0; i < (ps.features ?? []).length; i++) {
    const feature = (ps.features ?? [])[i]!;
    const converted = convertFeature(feature, i, sequenceLength, circular);
    const qualifiers = perFeatureQualifiers[i];
    if (qualifiers && Object.keys(qualifiers).length > 0) {
      converted.qualifiers = { ...converted.qualifiers, ...qualifiers };
    }
    features.push(converted);
  }

  const normalizedFilename = filename.replace(/\\/g, "/");
  const fallbackName =
    normalizedFilename
      .slice(normalizedFilename.lastIndexOf("/") + 1)
      .replace(/\.dna$/i, "") || tr("未命名");
  // Coerce to string: bio-parsers' notes XML goes through fast-xml-parser,
  // whose parseTagValue coerces purely numeric names (e.g. "123", "0") to
  // numbers — optional chaining would then crash or silently drop them.
  const parsedName = String(ps.name ?? "").trim();
  const safeName =
    parsedName && !parsedName.includes("/") && !parsedName.includes("\\")
      ? parsedName
      : fallbackName;

  return {
    name: safeName,
    sequence: ps.sequence.toUpperCase(),
    circular: ps.circular ?? false,
    features,
    accession: ps.accession,
    version: ps.version,
  };
}

/**
 * Parse a multi-record FASTA text into an array of SequenceDocuments.
 *
 * Each record becomes a separate document. Useful for batch import
 * of primer lists, target sequences, or multi-gene panels.
 *
 * @throws {Error} if the parser fails or returns no data.
 */
export function parseMultiFasta(text: string): SequenceDocument[] {
  if (!text || text.trim().length === 0) {
    throw new Error(tr("FASTA 文件是空的"));
  }

  const results = fastaToJson(text);

  if (!results || results.length === 0) {
    throw new Error(tr("无法从 FASTA 文件里读出序列"));
  }

  const docs: SequenceDocument[] = [];
  for (const result of results) {
    if (!result || !result.success || !result.parsedSequence) continue;
    const ps = result.parsedSequence;
    if (!ps.sequence || ps.sequence.length === 0) continue;
    docs.push({
      name: ps.name ?? tr("序列 {0}", docs.length + 1),
      sequence: ps.sequence.toUpperCase(),
      circular: false,
      features: [],
    });
  }

  if (docs.length === 0) {
    throw new Error(tr("FASTA 文件里没有找到有效的序列"));
  }

  return docs;
}
