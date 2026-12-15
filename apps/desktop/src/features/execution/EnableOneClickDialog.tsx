import { ConfirmModalDialog } from './ConfirmModalDialog';

export type EnableOneClickDialogProps = {
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
};

export function EnableOneClickDialog({ onConfirm, onCancel }: EnableOneClickDialogProps) {
  return (
    <ConfirmModalDialog
      title="Enable one-click trading?"
      confirmLabel="Enable"
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <p>
        Orders, position closes, partial closes, and reversals will be sent immediately, without a confirmation step or
        any chance to review them first.
      </p>
      <p>
        MT5 OrderCheck still runs before every order and the trading safety gates stay active. You can turn one-click
        trading off again at any time.
      </p>
    </ConfirmModalDialog>
  );
}
