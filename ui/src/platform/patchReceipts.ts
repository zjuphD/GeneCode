/**
 * One terminal receipt per agent patch proposal (GeneCode 2026-10-22).
 *
 * A proposal is "open" from the moment its preview is shown until the user applies or cancels it.
 * When the preview disappears any other way (manual edit, tab or project switch, file open, undo,
 * redo, history restore), the open proposal is expired: it gets one `rejected` receipt and the editor
 * says why. Apply and cancel call `claim()` first, so the document change they cause is not mistaken
 * for an expiry. A proposal replaced by a newer one is rejected as superseded.
 */
import { tr } from "../i18n/messages";
import { useEffect, useState } from "react";
import type { PatchPreview } from "../agent/patchTypes";

export type PatchReceiptStatus = "previewed" | "rejected" | "applied";

export interface PatchReceiptOutcome {
  requestId: string;
  status: PatchReceiptStatus;
  detail?: string;
  errors?: string[];
  document?: unknown;
}

export type PatchReceiptSender = (outcome: PatchReceiptOutcome) => void;

export const PATCH_EXPIRED_DETAIL = "预览之后文档已变化，预览已失效";
export const PATCH_EXPIRED_STATUS = "预览已失效（文档已变化），补丁未应用";
export const PATCH_SUPERSEDED_DETAIL = "已被新的补丁替换";

export interface PatchReceiptLedger {
  /** A new proposal arrived: every other open proposal is rejected as superseded. */
  incoming(requestId: string): void;
  /** Send an outcome. `previewed` opens the proposal; `applied` and `rejected` are terminal and sent once. */
  send(outcome: PatchReceiptOutcome): void;
  /** The user is deciding (apply or cancel): the proposal stops being open, so its preview ending is not an expiry. */
  claim(): void;
  /** The open preview ended without a decision. Returns how many proposals were expired. */
  expire(detail: string): number;
  isSettled(requestId: string): boolean;
}

export function createPatchReceiptLedger(deliver: PatchReceiptSender): PatchReceiptLedger {
  const open = new Set<string>();
  const settled = new Set<string>();

  const finish = (outcome: PatchReceiptOutcome): void => {
    if (settled.has(outcome.requestId)) return;
    settled.add(outcome.requestId);
    open.delete(outcome.requestId);
    deliver(outcome);
  };

  return {
    incoming(requestId) {
      for (const other of [...open]) {
        if (other === requestId) continue;
        finish({ requestId: other, status: "rejected", detail: tr(PATCH_SUPERSEDED_DETAIL), errors: [] });
      }
    },
    send(outcome) {
      if (outcome.status === "previewed") {
        settled.delete(outcome.requestId);
        open.add(outcome.requestId);
        deliver(outcome);
        return;
      }
      finish(outcome);
    },
    claim() {
      open.clear();
    },
    expire(detail) {
      const expired = [...open];
      for (const requestId of expired) {
        finish({ requestId, status: "rejected", detail, errors: [] });
      }
      return expired.length;
    },
    isSettled(requestId) {
      return settled.has(requestId);
    },
  };
}

/**
 * Keeps the ledger for the editor shell. When the pending preview goes away without a decision,
 * the open proposal is expired and the status line says so.
 */
export function usePatchReceiptLedger(options: {
  pendingPreview: PatchPreview | null;
  setStatus: (message: string | null, type: "success" | "error" | null) => void;
  send: PatchReceiptSender;
}): PatchReceiptLedger {
  const { pendingPreview, setStatus, send } = options;
  const [ledger] = useState(() => createPatchReceiptLedger(send));
  useEffect(() => {
    if (pendingPreview !== null) return;
    if (ledger.expire(tr(PATCH_EXPIRED_DETAIL)) > 0) setStatus(tr(PATCH_EXPIRED_STATUS), "error");
  }, [pendingPreview, ledger, setStatus]);
  return ledger;
}
