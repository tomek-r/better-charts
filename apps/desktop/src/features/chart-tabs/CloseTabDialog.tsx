import { useState } from 'react';
import { ConfirmModalDialog } from '../execution/ConfirmModalDialog';
import { setAsksBeforeTabClose } from './tabCloseConfirmation';

interface CloseTabDialogProps {
  readonly label: string;
  readonly onConfirm: () => void;
  readonly onDismiss: () => void;
}

/** The question a closing chart tab asks: close it, and optionally stop asking from now on. */
export function CloseTabDialog({ label, onConfirm, onDismiss }: CloseTabDialogProps) {
  const [dontAskAgain, setDontAskAgain] = useState(false);

  const confirm = (): void => {
    if (dontAskAgain) {
      setAsksBeforeTabClose(false);
    }
    onConfirm();
  };

  // Dismissing stores nothing even with the box ticked: only a close that happened answers the question.
  return (
    <ConfirmModalDialog portal title="Close tab?" confirmLabel="Close tab" onConfirm={confirm} onCancel={onDismiss}>
      <p>
        <strong>{label}</strong> will close. Its drawings and chart settings are kept and return when you open the
        symbol again. The tab's layout is not kept.
      </p>
      <label className="close-tab-dialog-choice">
        <input type="checkbox" checked={dontAskAgain} onChange={(event) => setDontAskAgain(event.target.checked)} />
        Don't ask again
      </label>
      <p className="close-tab-dialog-hint">You can turn this back on in App settings, under Appearance.</p>
    </ConfirmModalDialog>
  );
}
