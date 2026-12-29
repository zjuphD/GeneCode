import { tr } from "../i18n/messages";
/** A WorkBuddy context block becomes an editable draft mention. Keep its title on
 * the first line. Deliberately omit sequence, document names and arbitrary text. */
export type PinnedReference = {
  referenceId: string;
  docId: string;
  versionId: string;
  baseHash: string;
  start: number;
  end: number;
  length: number;
  wrapsOrigin: boolean;
  stale: boolean;
  active: boolean;
};

export function isWorkBuddyHost(name?: string): boolean {
  return /^workbuddy(?: desktop)?$/i.test(name?.trim() ?? "");
}

export function workBuddyQuote(ref: PinnedReference) {
  if (!/^ref-[0-9a-f]{32}$/.test(ref.referenceId) || !/^doc-[0-9a-f]{10}$/.test(ref.docId)
      || !/^v\d+-[0-9a-f]{6}$/.test(ref.versionId) || !/^fnv1a64-v1:[0-9a-f]{16}$/.test(ref.baseHash)
      || ![ref.start, ref.end, ref.length].every(n => Number.isSafeInteger(n) && n >= 0)
      || !ref.length || ref.stale || !ref.active || ref.wrapsOrigin !== (ref.start > ref.end)
      || (!ref.wrapsOrigin && ref.end - ref.start !== ref.length)) {
    throw new Error(tr("引用已变化，请重新选中后引用"));
  }
  const label = "GeneCode · " + ref.length + " bp · " + (ref.start + 1) + "–" + ref.end
    + (ref.wrapsOrigin ? tr("（跨原点）") : "");
  const text = [
    label,
    tr("GeneCode 引用选区，使用 genecode_read_state(reference_id='") + ref.referenceId + tr("') 读取。"),
    "docId=" + ref.docId + " versionId=" + ref.versionId + " baseHash=" + ref.baseHash,
    "0-based [" + ref.start + ", " + ref.end + ") wrapsOrigin=" + ref.wrapsOrigin,
    tr("若该编号已失效，请重新引用，勿用其他选区替代。"),
  ].join("\n");
  return { content: [{ type: "text" as const, text }] };
}
