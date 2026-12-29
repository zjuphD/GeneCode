import { tr } from "../i18n/messages";
import { useState, useSyncExternalStore } from "react";
import Popover from "@mui/material/Popover";
import { Link2, MessageSquareQuote } from "lucide-react";
import { postToHost, readBindingToolbar, subscribeBindingToolbar } from "../platform/embeddedHost";
import { requestSelectionQuote } from "../platform/selectionQuote";
import type { SequenceSelection } from "../types";

export function SelectionQuoteButton({ selection }: { selection?: SequenceSelection | null }) {
  const state = useSyncExternalStore(subscribeBindingToolbar, readBindingToolbar);
  const range = selection && selection.length > 0 ? selection : null;
  const hasSelection = Boolean(range || (selection === undefined && state?.bound));
  return (
    <div className="gc-selection-actions" role="group" aria-label={tr("选区引用")}>
      <button type="button" className="gc-quote-selection" disabled={!hasSelection || state?.pending}
        title={range ? (state?.bound ? tr("把选区加入当前对话草稿") : tr("同步这份文档，并把选区加入当前对话草稿")) : tr("先在序列或图谱中选择一段")}
        onClick={() => requestSelectionQuote(range ? { range } : undefined)}>
        <MessageSquareQuote aria-hidden="true" />{tr("引用到对话")}
      </button>
      <span className="gc-selection-caption">{range ? tr("已选 {0}–{1} · {2} bp", range.start + 1, range.end, range.length) : tr("选中序列或图谱标注")}</span>
    </div>
  );
}

export function EmbeddedToolbarActions() {
  const state = useSyncExternalStore(subscribeBindingToolbar, readBindingToolbar);
  const [anchor, setAnchor] = useState<{button:HTMLButtonElement; key:string; generation:number} | null>(null);
  const open = Boolean(anchor && state?.bound && anchor.key === state.documentKey && anchor.generation === state.generation);
  const identity = { documentKey: state?.documentKey, generation: state?.generation };
  const bound = state?.bound === true;
  return (
    <div className="gc-host-toolbar" aria-label={tr("BioSeeki 会话")}>
      <span title={state?.hint || undefined}>
        <button type="button" className="gc-bind-document" data-bound={bound}
          disabled={!state || (!bound && !state.canBind) || state.pending}
          aria-label={bound ? tr("已同步到对话") : tr("同步给 AI 对话")}
          aria-haspopup={bound ? "dialog" : undefined} aria-expanded={bound ? open : undefined}
          onClick={event => {
            if (state?.bound) setAnchor({ button: event.currentTarget, key: state.documentKey, generation: state.generation });
            else if (state?.canBind) postToHost("genecode:bind-current", identity);
          }}>
          {bound ? <i className="gc-sync-dot" aria-hidden="true" /> : <Link2 aria-hidden="true" />}
          <span>{state?.pending ? tr("处理中…") : bound ? tr("已同步") : <>{tr("同步")}<span className="gc-sync-long">{tr("给 AI 对话")}</span></>}</span>
        </button>
      </span>
      <Popover open={open} anchorEl={anchor?.button} onClose={() => setAnchor(null)}
        anchorOrigin={{vertical:"bottom",horizontal:"right"}} transformOrigin={{vertical:"top",horizontal:"right"}}
        slotProps={{paper:{className:"gc-sync-popover",role:"dialog","aria-label":tr("文档同步")}}}>
        <strong>{tr("已同步到当前对话")}</strong>
        <p>{tr("BioSeeki 可以读取这份文档。选中序列或特征，即可引用到对话草稿。")}</p>
        <button type="button" onClick={() => { setAnchor(null); postToHost("genecode:unbind-current",identity); }}>{tr("取消同步")}</button>
      </Popover>
    </div>
  );
}
