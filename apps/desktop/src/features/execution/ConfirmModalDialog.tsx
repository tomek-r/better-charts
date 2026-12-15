import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ModalDialog, ModalDialogButton, ModalDialogCloseButton } from '../../shared/ui/dialog/ModalDialog';
import { useModalExit } from '../../shared/ui/dialog/useModalExit';

export type ConfirmModalDialogProps = {
  readonly title: string;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  /** Portals the dialog into `document.body`, for callers whose own subtree could clip or stack under it. */
  readonly portal?: boolean;
  readonly children: ReactNode;
};

/**
 * A compact confirmation: a title, the consequence spelled out in the body and a Cancel/confirm pair.
 * The command leaves as the dialog closes: nothing it sent is ever undone by the exit animation.
 */
export function ConfirmModalDialog({
  title,
  confirmLabel,
  onConfirm,
  onCancel,
  portal = false,
  children,
}: ConfirmModalDialogProps) {
  const { backdropRef, closing, close } = useModalExit(onCancel);
  const confirm = () => {
    onConfirm();
    close();
  };

  const dialog = (
    <ModalDialog
      size="compact"
      title={title}
      onDismiss={onCancel}
      closing={closing}
      backdropRef={backdropRef}
      headerActions={<ModalDialogCloseButton label="Close confirmation" onClick={close} />}
      actions={
        <>
          <ModalDialogButton variant="secondary" type="button" onClick={close}>
            Cancel
          </ModalDialogButton>
          <ModalDialogButton variant="primary" type="button" onClick={confirm}>
            {confirmLabel}
          </ModalDialogButton>
        </>
      }
    >
      {children}
    </ModalDialog>
  );

  return portal ? createPortal(dialog, document.body) : dialog;
}
