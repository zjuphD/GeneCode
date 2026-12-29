import { useState } from "react";
import { tr } from "../i18n/messages";
import type { PreviewOperationRow } from "../agent/patchTypes";
import { CHANGE_LIST_COLLAPSED_COUNT, describePatchChange, type ChangeSequenceView } from "./patchChangeLabels";

function SequenceLine({ view, role }: { view: ChangeSequenceView; role: "before" | "after" }) {
  return (
    <div className={`patch-change-list__seq patch-change-list__seq--${role}`}>
      <span className="patch-change-list__seq-label">{view.label}</span>
      <code className="patch-change-list__seq-text" title={view.full}>{view.shown}</code>
      {view.truncated && <span className="patch-change-list__len">{tr("（共 {0} bp）", view.length)}</span>}
    </div>
  );
}

export function PatchChangeList({ operations }: { operations: readonly PreviewOperationRow[] }) {
  const [expanded, setExpanded] = useState(false);
  if (operations.length === 0) return null;
  const views = operations.map(describePatchChange);
  const hidden = views.length - CHANGE_LIST_COLLAPSED_COUNT;
  const visible = expanded || hidden <= 0 ? views : views.slice(0, CHANGE_LIST_COLLAPSED_COUNT);
  return (
    <div className="patch-change-list" aria-label={tr("改动明细")}>
      <ol className="patch-change-list__rows">
        {visible.map((view, index) => (
          <li key={`${index}-${view.id}`} className={`patch-change-list__row patch-change-list__row--${view.kind}`}>
            <span className="patch-change-list__kind">{view.label}</span>
            <span className="patch-change-list__where">
              {view.where}
              {view.delta !== "" && ` · ${view.delta}`}
            </span>
            {view.reason !== "" && <span className="patch-change-list__reason">{view.reason}</span>}
            {view.before !== null && <SequenceLine view={view.before} role="before" />}
            {view.after !== null && <SequenceLine view={view.after} role="after" />}
          </li>
        ))}
      </ol>
      {hidden > 0 && (
        <button type="button" className="patch-change-list__more" onClick={() => setExpanded((value) => !value)}>
          {expanded ? tr("收起") : tr("还有 {0} 处，展开", hidden)}
        </button>
      )}
    </div>
  );
}
