import { useEffect, useRef } from 'react';

export interface UseModalA11yOptions {
  open: boolean;
  onClose: () => void;
  initialFocusRef?: { readonly current: HTMLElement | null };
}

function isPointerOutsideDialog(e: PointerEvent, dialog: HTMLDialogElement): boolean {
  const rect = dialog.getBoundingClientRect();
  return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
}

/** Native <dialog> modal lifecycle: showModal(), Esc/back-gesture sync, closedby="any" with Safari fallback, and initial focus. */
export function useModalA11y({ open, onClose, initialFocusRef }: UseModalA11yOptions) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
      const preferred = initialFocusRef?.current;
      if (preferred && dialog.contains(preferred) && !preferred.matches(':disabled')) {
        preferred.focus();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, initialFocusRef]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      if (openRef.current) {
        onCloseRef.current();
      }
    };

    dialog.addEventListener('close', handleClose);

    // Fallback for browsers without native <dialog closedby="any"> (e.g. Safari)
    const supportsClosedBy = typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;
    let pressedOutside = false;

    const handlePointerDown = (e: PointerEvent) => {
      pressedOutside = dialog.open && isPointerOutsideDialog(e, dialog);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (pressedOutside && dialog.open && isPointerOutsideDialog(e, dialog)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    if (!supportsClosedBy) {
      dialog.addEventListener('pointerdown', handlePointerDown);
      dialog.addEventListener('pointerup', handlePointerUp);
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      if (!supportsClosedBy) {
        dialog.removeEventListener('pointerdown', handlePointerDown);
        dialog.removeEventListener('pointerup', handlePointerUp);
      }
    };
  }, []);

  const dialogProps = {
    closedby: 'any',
  } as Record<string, string>;

  return { dialogRef, dialogProps };
}
