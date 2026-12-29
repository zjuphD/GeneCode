/**
 * Sandbox-safe in-app confirmation modal.
 * Replaces native `window.confirm()`, which is silently blocked (returns false)
 * inside sandboxed MCP App iframes without `allow-modals`.
 */
import { tr } from "../i18n/messages";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, X } from "lucide-react";

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = tr("继续"),
  cancelLabel = tr("取消"),
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onCancel]);

  return createPortal(
    <div
      className="save-as-dialog__overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        className="save-as-dialog confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
      >
        <div className="save-as-dialog__header confirm-dialog__header">
          <span className="save-as-dialog__title-row">
            <AlertTriangle aria-hidden="true" />
            <h2 id="confirm-dialog-title">{title}</h2>
          </span>
          <button
            type="button"
            className="save-as-dialog__close"
            aria-label={tr("关闭")}
            onClick={onCancel}
          >
            <X aria-hidden="true" />
          </button>
        </div>

        <p className="confirm-dialog__message">{message}</p>

        <div className="save-as-dialog__actions">
          <button type="button" className="save-as-dialog__cancel" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`save-as-dialog__confirm${danger ? " confirm-dialog__confirm--danger" : ""}`}
            onClick={onConfirm}
            autoFocus
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
