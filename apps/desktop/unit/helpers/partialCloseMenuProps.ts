import { vi } from 'vitest';
import type { PartialCloseLimits } from '../../src/shared/trading/partialCloseVolume';

/** The props of one menu render; fresh mocks each call, so a rerender hands the menu other props. */
export function partialCloseMenuPropsOf(limits: PartialCloseLimits) {
  return {
    limits,
    onClosePart: vi.fn<(volume: string) => void>(),
    onCustomVolume: vi.fn<() => void>(),
  };
}
