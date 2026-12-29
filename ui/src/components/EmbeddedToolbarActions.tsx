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
    <div className="gc-selection-actions" role="group" aria-label="选区引用">
      <button type="button" className="gc-quote-selection" disabled={!hasSelection || state?.pending}
        title={range ? (state?.bound ? "把选区加入当前对话草稿" : "同步这份文档，并把选区加入当前对话草稿") : "先在序列或图谱中选择一段"}
        onClick={() => requestSelectionQuote(range ? { range } : undefined)}>
        <MessageSquareQuote aria-hidden="true" />引用到对话
      </button>
      <span className="gc-selection-caption">{range ? `已选 ${range.start + 1}–${range.end} · ${range.length} bp` : "选中序列或图谱标注"}</span>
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
    <div className="gc-host-toolbar" aria-label="BioSeeki 会话">
      <span title={state?.hint || undefined}>
        <button type="button" className="gc-bind-document" data-bound={bound}
          disabled={!state || (!bound && !state.canBind) || state.pending}
          aria-label={bound ? "已同步到对话" : "同步给 AI 对话"}
          aria-haspopup={bound ? "dialog" : undefined} aria-expanded={bound ? open : undefined}
          onClick={event => {
            if (state?.bound) setAnchor({ button: event.currentTarget, key: state.documentKey, generation: state.generation });
            else if (state?.canBind) postToHost("genecode:bind-current", identity);
          }}>
          {bound ? <i className="gc-sync-dot" aria-hidden="true" /> : <Link2 aria-hidden="true" />}
          <span>{state?.pending ? "处理中…" : bound ? "已同步" : <>同步<span className="gc-sync-long">给 AI 对话</span></>}</span>
        </button>
      </span>
      <Popover open={open} anchorEl={anchor?.button} onClose={() => setAnchor(null)}
        anchorOrigin={{vertical:"bottom",horizontal:"right"}} transformOrigin={{vertical:"top",horizontal:"right"}}
        slotProps={{paper:{className:"gc-sync-popover",role:"dialog","aria-label":"文档同步"}}}>
        <strong>已同步到当前对话</strong>
        <p>BioSeeki 可以读取这份文档。选中序列或特征，即可引用到对话草稿。</p>
        <button type="button" onClick={() => { setAnchor(null); postToHost("genecode:unbind-current",identity); }}>取消同步</button>
      </Popover>
    </div>
  );
}
