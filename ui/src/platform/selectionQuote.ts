import { tr } from "../i18n/messages";
import { embedded, fromHost, postToHost, readBindingToolbar } from "./embeddedHost";
import { editorContextSignature, reportEditorContext } from "./editorContextReporter";
import type { SequenceFeature } from "../types";

type Report = Record<string, unknown>;
type Span = { start: number; end: number; wrapsOrigin?: boolean };
type Location = Span & { featureName?: string; featureId?: string; part?: string };
type Current = { report: Report; features: readonly SequenceFeature[]; focus: (range: Span) => void };

function validRange(r: Span, size: number, circular: boolean) {
  return Number.isSafeInteger(r.start) && Number.isSafeInteger(r.end) && r.start >= 0 && r.start < size &&
    r.end >= 0 && r.end <= size && (r.wrapsOrigin ? circular && r.start > r.end : r.end > r.start);
}

export function referenceLocations(features: readonly SequenceFeature[], selected: Span | undefined, size: number, circular: boolean, query: string) {
  const rows: Location[] = [];
  const needle = query.trim().toLowerCase();
  if (selected && validRange(selected, size, circular) && ("当前选区 selection " + (selected.start + 1) + ".." + selected.end).includes(needle)) {
    rows.push({start: selected.start, end: selected.end, wrapsOrigin: Boolean(selected.wrapsOrigin)});
  }
  for (const feature of features) {
    if (!feature.name || !feature.name.toLowerCase().includes(needle)) continue;
    const segments = feature.segments?.length ? feature.segments : [feature];
    const [first, second] = segments;
    const wraps = circular && segments.length === 2 && first && second && first.end === size && second.start === 0 && first.start > second.end;
    const parts: Span[] = wraps ? [{start: first.start, end: second.end, wrapsOrigin: true}] : segments;
    for (const [i, span] of parts.entries()) {
      if (!validRange(span, size, circular)) continue;
      rows.push({start:span.start, end:span.end, wrapsOrigin:Boolean(span.wrapsOrigin), featureName:feature.name, featureId:feature.id,
        ...(parts.length > 1 ? {part:(i + 1) + "/" + parts.length} : {})});
      if (rows.length === 18) return rows;
    }
  }
  return rows;
}

type Expected = { identity?: { instanceId?: string; tabId?: string; panelId?: string }; fingerprint?: string; selection?: Span };
type QuoteRequest = { expected?: Expected; label?: string; range?: Span; allowBind?: boolean };
function sameRange(a?: Span, b?: Span) {
  return Boolean(a && b && a.start === b.start && a.end === b.end && Boolean(a.wrapsOrigin) === Boolean(b.wrapsOrigin));
}
function matches(report: Report | undefined, expected: Expected) {
  const id = report?.editorIdentity as Expected["identity"];
  const doc = report?.currentSequenceDocument as {sha256?: string} | undefined;
  return Boolean(id?.tabId && id.instanceId && id.tabId === expected.identity?.tabId &&
    id.instanceId === expected.identity.instanceId && id.panelId === expected.identity.panelId &&
    doc?.sha256 && doc.sha256 === expected.fingerprint && sameRange(report?.currentSelection as Span, expected.selection));
}
export function requestSelectionQuote(options: QuoteRequest = {}) {
  if (embedded) window.dispatchEvent(new CustomEvent("genecode:quote-live", { detail:options }));
}
export function listenForSelectionQuotes(read: () => Current | null) {
  if (!embedded) return;
  let epoch = 0;
  const submit = async (options: QuoteRequest = {}) => {
    const ticket = ++epoch;
    try {
      const report = read()?.report;
      if (!report?.currentSelection || !report.editorIdentity) throw new Error(tr("请先选中要引用的区段。"));
      if ((options.expected && !matches(report,options.expected)) || (options.range && !sameRange(report.currentSelection as Span, options.range))) {
        throw new Error(tr("选区已变化，请重新引用。"));
      }
      const signature = editorContextSignature(report);
      if (!await reportEditorContext(report)) throw new Error(tr("选区同步失败，请重新引用。"));
      if (ticket !== epoch) return;
      if (signature !== editorContextSignature(read()?.report ?? null)) throw new Error(tr("选区或文档已更改，请重新引用。"));
      const doc = report.currentSequenceDocument as { sha256?: string };
      postToHost("genecode:quote-selection", { identity:report.editorIdentity, fingerprint:doc.sha256, selection:report.currentSelection,
        confirmLive:true, allowBind:options.allowBind !== false && !options.expected, ...(options.label ? {label:options.label} : {}) });
    } catch (error) {
      if (ticket === epoch) postToHost("genecode:quote-error", { message:error instanceof Error ? error.message : tr("选区暂不可用。") });
    }
  };
  const onMessage = (e: MessageEvent) => {
    if (!fromHost(e)) return;
    if (e.data.type === "bioseeki:request-quote") { void submit({expected:e.data.expected,allowBind:false}); return; }
    const port = e.ports[0];
    if (e.data.type !== "bioseeki:reference-location" || !port) return;
    try {
      const current = read();
      if (e.data.operation === "validate-quote") {
        const ok = Boolean(e.data.intent) && matches(current?.report,e.data.intent);
        port.postMessage({ok,error:ok ? undefined : tr("选区或文档已变化，请重新引用。")});
        return;
      }
      const doc = current?.report.currentSequenceDocument as { sha256?: string; name?: string; sequence: string; circular?: boolean } | undefined;
      const id = current?.report.editorIdentity as { instanceId?: string; tabId?: string } | undefined;
      const { scope, operation, location } = e.data;
      if (!readBindingToolbar()?.bound || !current || !doc?.sha256 || !id?.instanceId || !id.tabId ||
          doc.sha256 !== scope?.fingerprint || doc.name !== scope.name || id.instanceId !== scope.instanceId || id.tabId !== scope.tabId) {
        throw new Error(tr("请在本对话关联引用时的文档版本。"));
      }
      const size = doc.sequence.length;
      if (operation === "list") {
        const selection = current.report.currentSelection as Span | undefined;
        const rows = referenceLocations(current.features, selection, size, doc.circular === true, String(e.data.query ?? ""));
        port.postMessage({ok:true, rows});
      } else if (operation === "focus" && location && validRange(location, size, doc.circular === true)) {
        current.focus({start:location.start, end:location.end, wrapsOrigin:location.wrapsOrigin === true});
        port.postMessage({ok:true});
      } else {
        throw new Error(tr("这条引用的坐标无效。"));
      }
    } catch (error) {
      port.postMessage({ok:false,error:error instanceof Error ? error.message : tr("引用暂不可用。")});
    } finally { port.close(); }
  };
  window.addEventListener("message", onMessage);
  const onQuote = (event: Event) => { void submit((event as CustomEvent<QuoteRequest>).detail || {}); };
  window.addEventListener("genecode:quote-live", onQuote);
  return () => { epoch++; window.removeEventListener("message", onMessage); window.removeEventListener("genecode:quote-live", onQuote); };
}
