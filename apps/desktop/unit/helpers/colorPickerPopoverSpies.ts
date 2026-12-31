import { vi } from 'vitest';

/** The callbacks the colour popover reports to: the colour it hands over and how it asked to be closed. */
export interface PopoverCallbackSpies {
  readonly onColorChange: (color: string) => void;
  readonly onClose: (returnFocus: boolean) => void;
}

/** Spies on both callbacks of the colour popover, so a case sees what the picker reported to its owner. */
export function spyPopoverCallbacks(): PopoverCallbackSpies {
  return {
    onColorChange: vi.fn<(color: string) => void>(),
    onClose: vi.fn<(returnFocus: boolean) => void>(),
  };
}
