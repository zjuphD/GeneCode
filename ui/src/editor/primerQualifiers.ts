import { tr } from "../i18n/messages";
/**
 * GeneCode 引物注释的可选字段（对话写回的引物，2026-10-22）。
 *
 * 面板插件已经按绑定序列算出结合区与 GC，并校验过台账编号；这里只把格式正确的值写成 qualifiers。
 * 格式不对的一项直接丢弃，不影响坐标。估算 Tm 与方法由宿主随命令提供。
 */

/** 核苷酸字母（IUPAC，含简并码）。只做形状检查，长度上限比插件的 200 bp 宽松，免得误丢已校验过的值。 */
const NUCLEOTIDES = /^[ACGTRYSWKMBDHVN]{1,500}$/;
/** 实验记录引物台账编号（record.py 的 引物.csv，形如 P-0001）。 */
const LEDGER_ID = /^P-\d{4,}$/;
/** 百分比或 Tm 的十进制数，如 50.0、61.2。 */
const DECIMAL = /^\d{1,3}(\.\d{1,2})?$/;

export interface PrimerQualifierFields {
  /** 写进 qualifiers 的键值（GenBank 写法：每个键对应一个字符串数组）。 */
  qualifiers: Record<string, string[]>;
  /** 实际写入的字段（给用户看的中文名），用于回执说明。 */
  written: string[];
}

function scalar(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

export function primerQualifiersFromArgs(args: Record<string, unknown>): PrimerQualifierFields {
  const qualifiers: Record<string, string[]> = {};
  const written: string[] = [];
  const sequence = scalar(args, "sequence").toUpperCase();
  if (NUCLEOTIDES.test(sequence)) {
    qualifiers.sequence = [sequence];
    written.push(tr("序列"));
  }
  const binding = scalar(args, "binding_sequence").toUpperCase();
  if (NUCLEOTIDES.test(binding)) {
    qualifiers.binding_sequence = [binding];
    written.push(tr("结合核心"));
  }
  const gc = scalar(args, "gc_percent");
  if (DECIMAL.test(gc)) {
    qualifiers.gc_percent = [gc];
    written.push("GC");
  }
  const tm = scalar(args, "tm");
  if (/^-?\d{1,3}(\.\d{1,2})?$/.test(tm)) {
    qualifiers.tm = [tm];
    const method = scalar(args, "tm_method");
    if (method && method.length <= 256 && !/[\r\n]/.test(method)) qualifiers.tm_method = [method];
    written.push("Tm");
  }
  const ledger = scalar(args, "ledger_id");
  if (LEDGER_ID.test(ledger)) {
    qualifiers.ledger_id = [ledger];
    written.push(tr("台账编号"));
  }
  return { qualifiers, written };
}
