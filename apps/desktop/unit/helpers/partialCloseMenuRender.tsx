import { render } from '@testing-library/react';
import { PartialCloseMenu } from '../../src/features/partial-close/PartialCloseMenu';
import type { PartialCloseLimits } from '../../src/shared/trading/partialCloseVolume';
import { partialCloseMenuPropsOf } from './partialCloseMenuProps';

/** Mounts the preset menu on the given limits, with fresh callback spies behind it. */
export function renderPartialCloseMenu(limits: PartialCloseLimits) {
  return render(<PartialCloseMenu {...partialCloseMenuPropsOf(limits)} />);
}
