import { vi } from 'vitest';
import { PartialCloseMenuButton } from '../../src/features/partial-close/PartialCloseMenuButton';
import type { PartialCloseLimits } from '../../src/shared/trading/partialCloseVolume';

/** One lot in 0.01 lot steps: 25, 50 and 75% each leave a valid partial position behind. */
const BUTTON_LIMITS: PartialCloseLimits = { volume: '1.00', min: '0.01', step: '0.01' };

/** The menu's own accessible name, shared with the trigger that opens it. */
export const MENU_NAME = 'Close part of position';

/** The two host callbacks the trigger hands a volume the user picked to. */
export interface HostCallbacks {
  readonly onClosePart: (volume: string) => void;
  readonly onCustomVolume: () => void;
}

/** A spy behind each host callback. */
export function hostCallbacksOf(): HostCallbacks {
  return {
    onClosePart: vi.fn<(volume: string) => void>(),
    onCustomVolume: vi.fn<() => void>(),
  };
}

/** The trigger as a host surface renders it: the host's own class and disabled state on the shared button. */
export function partialCloseButtonOf(
  { onClosePart, onCustomVolume }: HostCallbacks,
  disabled: boolean,
  className: string,
) {
  return (
    <PartialCloseMenuButton
      limits={BUTTON_LIMITS}
      disabled={disabled}
      className={className}
      onClosePart={onClosePart}
      onCustomVolume={onCustomVolume}
    />
  );
}
