import type { MagnetKeyHold } from '../../chart/engine/tools/drawingMagnet';

/** The three modifier flags every pointer and keyboard event carries. */
export interface MagnetKeyFlags {
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

/** No modifier key held: what a released key and a window blur fall back to. */
export const MAGNET_KEYS_RELEASED: MagnetKeyFlags = { ctrlKey: false, metaKey: false, shiftKey: false };

/** Where the held-key wiring listens: the browser window in the app, a stand-in in tests. */
export type MagnetKeyTarget = Pick<Window, 'addEventListener' | 'removeEventListener'>;

/**
 * What the modifier keys held over a gesture do to the magnet: Shift switches it off and wins over the other
 * keys, a held Ctrl or Cmd inverts it, and no held key leaves the saved settings in force.
 */
export function magnetKeyHoldOf(keys: MagnetKeyFlags): MagnetKeyHold {
  if (keys.shiftKey) {
    return 'off';
  }
  if (keys.ctrlKey || keys.metaKey) {
    return 'invert';
  }
  return 'none';
}

/**
 * Feeds `applyHold` the held-key state of every pointer and keyboard event on `target`, in the capture
 * phase, so the held keys are known before the chart answers a press or a move. Every event carries its own
 * flags, so a key released outside the window is still seen, and a blur releases them all. Only a state
 * that changed is reported; the returned detach drops every listener.
 */
export function attachMagnetKeyHold(target: MagnetKeyTarget, applyHold: (hold: MagnetKeyHold) => void): () => void {
  let reported: MagnetKeyHold = 'none';
  const reportKeys = (keys: MagnetKeyFlags): void => {
    const hold = magnetKeyHoldOf(keys);
    if (hold === reported) {
      return;
    }
    reported = hold;
    applyHold(hold);
  };
  const reportEvent = (event: PointerEvent | KeyboardEvent): void => reportKeys(event);
  const reportBlur = (): void => reportKeys(MAGNET_KEYS_RELEASED);
  target.addEventListener('pointerdown', reportEvent, true);
  target.addEventListener('pointermove', reportEvent, true);
  target.addEventListener('keydown', reportEvent, true);
  target.addEventListener('keyup', reportEvent, true);
  target.addEventListener('blur', reportBlur);
  return () => {
    target.removeEventListener('pointerdown', reportEvent, true);
    target.removeEventListener('pointermove', reportEvent, true);
    target.removeEventListener('keydown', reportEvent, true);
    target.removeEventListener('keyup', reportEvent, true);
    target.removeEventListener('blur', reportBlur);
  };
}
