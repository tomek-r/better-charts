import type { OpenPosition } from '../../shared/bridge/types';
import { volumeWithUnit } from '../../shared/format';
import { ConfirmModalDialog } from './ConfirmModalDialog';

/** A whole or partial close of one position, waiting for the trader's confirmation. */
type CloseAction = {
  readonly kind: 'close';
  readonly position: OpenPosition;
  readonly volume: string | null;
};

/** A reversal of one position, which closes it before opening the opposite side. */
type ReverseAction = {
  readonly kind: 'reverse';
  readonly position: OpenPosition;
};

export type PendingPositionAction = CloseAction | ReverseAction;

interface PositionActionConfirmDialogProps {
  readonly action: PendingPositionAction;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

function sideLabel(position: OpenPosition): string {
  return position.side.toUpperCase();
}

function oppositeSideLabel(position: OpenPosition): string {
  return position.side.toLowerCase() === 'buy' ? 'SELL' : 'BUY';
}

function dialogTitle(action: PendingPositionAction): string {
  if (action.kind === 'reverse') {
    return 'Reverse position?';
  }
  return action.volume === null ? 'Close position?' : 'Close part of position?';
}

function confirmLabel(action: PendingPositionAction): string {
  if (action.kind === 'reverse') {
    return 'Reverse position';
  }
  if (action.volume === null) {
    return 'Close position';
  }
  return `Close ${volumeWithUnit(action.volume)}`;
}

/** "EURUSD BUY, 0.25 units": the position, its side and the volume a dialog is about. */
function positionSummary(position: OpenPosition, volume: string): string {
  return `${position.symbol} ${sideLabel(position)}, ${volume}`;
}

/** "EURUSD BUY to SELL, 1 units": the side that leaves and the one that takes its place. */
function reversalSummary(action: ReverseAction): string {
  const { symbol } = action.position;
  const sides = `${sideLabel(action.position)} to ${oppositeSideLabel(action.position)}`;
  const volume = volumeWithUnit(action.position.volume);
  return `${symbol} ${sides}, ${volume}`;
}

function CloseSummary({ action }: { readonly action: CloseAction }) {
  const volume = volumeWithUnit(action.volume ?? action.position.volume);
  return (
    <>
      <p>{positionSummary(action.position, volume)}</p>
      <p>Enable one-click trading in Trading settings to skip this confirmation.</p>
    </>
  );
}

function ReverseSummary({ action }: { readonly action: ReverseAction }) {
  return (
    <>
      <p>{reversalSummary(action)}</p>
      <p>The current position closes first and the opposite side opens at market once the close is confirmed.</p>
    </>
  );
}

function ActionSummary({ action }: { readonly action: PendingPositionAction }) {
  if (action.kind === 'reverse') {
    return <ReverseSummary action={action} />;
  }
  return <CloseSummary action={action} />;
}

export function PositionActionConfirmDialog({ action, onConfirm, onCancel }: PositionActionConfirmDialogProps) {
  return (
    <ConfirmModalDialog
      title={dialogTitle(action)}
      confirmLabel={confirmLabel(action)}
      portal
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <ActionSummary action={action} />
    </ConfirmModalDialog>
  );
}
