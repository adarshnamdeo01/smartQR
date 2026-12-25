import { useEffect, useId, useRef } from "react";
import { AlertCircle } from "lucide-react";

/**
 * Accessible native modal confirmation dialog using `<dialog>.showModal()`.
 */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  retryLabel = "Retry",
  cancelLabel = "Cancel",
  tone = "danger",
  busy = false,
  error = "",
  onConfirm,
  onCancel
}) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.returnValue = "";
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  function handleClose() {
    const dialog = dialogRef.current;
    if (dialog) dialog.returnValue = "";
    if (open) {
      onCancel?.();
    }
  }

  function isPointerOutside(event, dialog) {
    const r = dialog.getBoundingClientRect();
    return (
      event.clientX < r.left ||
      event.clientX > r.right ||
      event.clientY < r.top ||
      event.clientY > r.bottom
    );
  }

  return (
    <dialog
      ref={dialogRef}
      className="confirm-dialog"
      aria-labelledby={titleId}
      closedby="any"
      onClose={handleClose}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onPointerDown={(e) => {
        if (!busy && !("closedBy" in HTMLDialogElement.prototype) && dialogRef.current) {
          pressedOutsideRef.current = isPointerOutside(e, dialogRef.current);
        }
      }}
      onPointerUp={(e) => {
        if (
          !busy &&
          !("closedBy" in HTMLDialogElement.prototype) &&
          dialogRef.current &&
          pressedOutsideRef.current &&
          isPointerOutside(e, dialogRef.current)
        ) {
          dialogRef.current.close();
        }
        pressedOutsideRef.current = false;
      }}
    >
      <div className="confirm-dialog-body">
        <h1 id={titleId} className="confirm-dialog-title">
          {title}
        </h1>
        {message && <p className="confirm-dialog-message">{message}</p>}
        {error && (
          <div className="error-box" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        <div className="confirm-dialog-actions">
          <button
            type="button"
            className="btn secondary small"
            autoFocus
            disabled={busy}
            onClick={() => onCancel?.()}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${tone === "danger" ? "danger" : "primary"} small`}
            disabled={busy}
            onClick={() => onConfirm?.()}
          >
            {busy ? "Please wait…" : error ? retryLabel : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
