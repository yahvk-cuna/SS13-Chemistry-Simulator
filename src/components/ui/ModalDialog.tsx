import { X } from 'lucide-react';
import type { CSSProperties, ReactNode, RefObject } from 'react';
import { useModalA11y } from '../useModalA11y';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  titleId: string;
  title: ReactNode;
  width?: string;
  className?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  headerExtra?: ReactNode;
  closeAriaLabel?: string;
  children: ReactNode;
}

export function ModalDialog({
  open,
  onClose,
  titleId,
  title,
  width = '640px',
  className,
  initialFocusRef,
  headerExtra,
  closeAriaLabel = '关闭弹窗',
  children,
}: ModalDialogProps) {
  const { dialogRef, dialogProps } = useModalA11y({ open, onClose, initialFocusRef });

  const closeButton = (
    <button
      type="button"
      className="btn btn-icon"
      style={{ minWidth: 32, minHeight: 32 }}
      onClick={onClose}
      aria-label={closeAriaLabel}
    >
      <X size={15} aria-hidden="true" />
    </button>
  );

  return (
    <dialog
      ref={dialogRef}
      className={`modal-dialog${className ? ` ${className}` : ''}`}
      aria-labelledby={titleId}
      style={{ '--modal-width': width } as CSSProperties}
      {...dialogProps}
    >
      {open && (
        <>
          <div className="modal-header">
            <h1 id={titleId} className="panel-title">
              {title}
            </h1>
            {headerExtra ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {headerExtra}
                {closeButton}
              </div>
            ) : (
              closeButton
            )}
          </div>
          {children}
        </>
      )}
    </dialog>
  );
}
