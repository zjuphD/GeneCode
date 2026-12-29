import { tr } from "../i18n/messages";
import type { SequenceDocument, SequenceFeature } from "../types";
import { fingerprintDocument } from "../agent/fingerprint";
import { exportSequenceFile, parseSequenceFile } from "../editor/fileFormats";

export type OpenedDocument = { doc: SequenceDocument; path: string | null; dirty: boolean };
export type DocumentCommandResult = {
  action: string; name: string; length: number; featureCount: number; fingerprint: string;
  sourceSha256?: string; exportBase64?: string; path?: string;
};
export interface DocumentCommandPorts {
  read: () => SequenceDocument | null;
  open: (documents: OpenedDocument[]) => void;
  ready: () => boolean;
  report: (doc: SequenceDocument) => Promise<boolean>;
}
const MAX_BASES = 200_000;
const MAX_FEATURES = 2000;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function nameOf(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 200 || /[\r\n\0]/.test(value)) throw new Error(tr("需要有效的序列名称（最多 200 字）"));
  return value.trim();
}
/** Strict canonical input: never silently clip coordinates or invent a strand. */
export function validateDocument(value: unknown): SequenceDocument {
  if (!record(value) || typeof value.sequence !== "string" || value.sequence.length > MAX_BASES ||
      !/^[ACGTRYSWKMBDHVN]*$/i.test(value.sequence) || typeof value.circular !== "boolean" || !Array.isArray(value.features) || value.features.length > MAX_FEATURES) {
    throw new Error(tr("文档需含 name、sequence（IUPAC DNA）、circular 和 features；序列上限 20 万 bp、注释上限 2000 条"));
  }
  const doc = structuredClone(value) as unknown as SequenceDocument;
  doc.name = nameOf(doc.name);
  doc.sequence = doc.sequence.toUpperCase();
  const ids = new Set<string>();
  for (const f of doc.features) {
    if (!record(f) || typeof f.id !== "string" || !f.id || ids.has(f.id) || typeof f.type !== "string" || !f.type ||
        typeof f.name !== "string" || !f.name || ![1, -1].includes(f.strand) || !record(f.qualifiers)) throw new Error(tr("注释需有唯一 id、name、type、strand（1/-1）和 qualifiers"));
    ids.add(f.id);
    for (const values of Object.values(f.qualifiers)) if (!Array.isArray(values) || values.some(v => typeof v !== "string")) throw new Error(tr("qualifiers 的每个值须为字符串数组"));
    const valid = (start: number, end: number) => Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= doc.sequence.length;
    if (f.segments !== undefined) {
      if (!Array.isArray(f.segments) || !f.segments.length || f.segments.some(s => !record(s) || !valid(s.start, s.end)) ||
          f.start !== f.segments[0]?.start || f.end !== f.segments[f.segments.length - 1]?.end || (!doc.circular && f.start > f.end)) throw new Error(tr("分段注释的区间无效"));
    } else if (!valid(f.start, f.end)) throw new Error(tr("注释「{0}」坐标越界或缺少跨原点 segments", f.name));
  }
  return doc;
}
function bytesFromBase64(value: unknown): Uint8Array {
  if (typeof value !== "string" || value.length > 3_000_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error(tr("文件内容无效或过大"));
  return Uint8Array.from(atob(value), c => c.charCodeAt(0));
}
function base64FromBytes(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
export async function executeDocumentCommand(args: Record<string, unknown>, ports: DocumentCommandPorts) {
  if (!ports.ready()) return { ok: false, error: tr("编辑器正在恢复或有待确认补丁，请先完成当前操作") };
  const action = String(args.action ?? "");
  const before = ports.read();
  const beforeHash = before ? fingerprintDocument(before) : null;
  const unchanged = () => (ports.read() ? fingerprintDocument(ports.read()!) : null) === beforeHash;
  if (args.baseHash !== undefined && args.baseHash !== beforeHash) return { ok: false, error: tr("当前文档已变化，未执行文档操作") };
  let documents: OpenedDocument[];
  let topologyNotice = false;
  if (action === "create") {
    const doc = args.document === undefined
      ? validateDocument({ name: args.name, sequence: "", circular: false, features: [] }) : validateDocument(args.document);
    documents = [{ doc, path: null, dirty: true }];
  } else if (action === "duplicate") {
    if (!before) return { ok: false, error: tr("没有可复制的当前序列") };
    documents = [{ doc: validateDocument({ ...structuredClone(before), name: nameOf(args.name) }), path: null, dirty: true }];
  } else if (action === "open") {
    if (typeof args.path !== "string" || typeof args.sourceSha256 !== "string") throw new Error(tr("打开文件须由宿主提供已授权文件及摘要"));
    const bytes = bytesFromBase64(args.contentsBase64);
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).map(v => v.toString(16).padStart(2, "0")).join("");
    if (digest !== args.sourceSha256) throw new Error(tr("文件内容校验失败，未导入"));
    const binary = /\.(dna|ab1|abi)$/i.test(args.path);
    const text = binary ? null : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // Parse every FASTA record individually; never silently skip a bad record.
    const records = /\.(fa|fasta|fna)$/i.test(args.path) && text ? text.trim().split(/(?=^>)/m).filter(Boolean) : [text ?? bytes];
    if (records.length > 32) throw new Error(tr("一次最多打开 32 个序列记录"));
    if (args.annotations && records.length !== 1) throw new Error(tr("配套注释只能用于单条序列文件"));
    documents = [];
    for (const contents of records) {
      const warnings: string[] = [];
      const parsed = await parseSequenceFile(contents, args.path, messages => warnings.push(...messages));
      const missingTopology = tr("FASTA 不含拓扑信息，已按线性导入");
      if (warnings.some(message => message !== missingTopology)) throw new Error(tr("文件解析需先核对：{0}", warnings.join("；")));
      if (warnings.includes(missingTopology) && args.circular === undefined) topologyNotice = true;
      if (args.circular !== undefined) {
        if (typeof args.circular !== "boolean" || !/\.(fa|fasta|fna)$/i.test(args.path)) throw new Error(tr("circular 仅用于明确指定 FASTA 的拓扑"));
        parsed.circular = args.circular;
      }
      if (args.annotations) parsed.features = [...parsed.features, ...structuredClone(args.annotations as SequenceFeature[])];
      documents.push({ doc: validateDocument(parsed), path: records.length === 1 ? args.path : null, dirty: Boolean(args.annotations) || args.circular !== undefined || records.length > 1 });
    }
  } else if (action === "export") {
    if (!before?.sequence) return { ok: false, error: tr("没有可导出的序列") };
    if (typeof args.path !== "string") throw new Error(tr("需要导出文件路径"));
    if (/\.(fa|fasta|fna)$/i.test(args.path) && before.features.length && args.allowLossy !== true) throw new Error(tr("FASTA 不保存注释；请使用 .gb/.gbk 或 .dna，或明确设置 allowLossy"));
    const serialized = exportSequenceFile(before, args.path);
    if (!unchanged()) throw new Error(tr("导出期间文档已变化，未写文件"));
    const data = typeof serialized === "string" ? new TextEncoder().encode(serialized) : serialized;
    const documentResult: DocumentCommandResult = { action, path: args.path, name: before.name, length: before.sequence.length, featureCount: before.features.length,
      fingerprint: beforeHash!, exportBase64: base64FromBytes(data) };
    return { ok: true, detail: tr("导出内容已生成，待宿主确认文件写入"), documentResult };
  } else return { ok: false, error: tr("文档操作仅支持 create、duplicate、open、export") };
  if (!unchanged() || !ports.ready()) return { ok: false, error: tr("准备期间编辑器或当前文档已变化，原标签未改动") };
  ports.open(documents);
  const first = documents[0]!.doc;
  if (!await ports.report(first)) return { ok: false, error: tr("新标签已创建，但编辑器状态尚未确认；请检查当前标签，勿重复新建") };
  const documentResult: DocumentCommandResult = { action, name: first.name, length: first.sequence.length, featureCount: first.features.length,
    fingerprint: fingerprintDocument(first), ...(typeof args.sourceSha256 === "string" ? { sourceSha256: args.sourceSha256 } : {}) };
  return { ok: true, detail: tr("已在新标签打开 {0}（{1} bp，{2} 个注释），原文档保留{3}{4}", first.name, first.sequence.length, first.features.length, documents.length > 1 ? tr("；共 {0} 个新标签", documents.length) : "", topologyNotice ? tr("；FASTA 未声明拓扑，按线性显示，可明确指定 circular") : ""), documentResult };
}
