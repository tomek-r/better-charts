import type { PartialCloseLimits } from '../../src/shared/trading/partialCloseVolume';

/** A 1.00 lot position: its quarter, half and three quarters are whole 0.1 lots, so all three stay valid. */
export const WHOLE_LOT: PartialCloseLimits = { volume: '1.00', min: '0.10000000', step: '0.10000000' };

/** The title the partial-close popover cases open the form under, e.g. `Close part of EURUSD BUY`. */
export const PARTIAL_CLOSE_TITLE = 'Close part of EURUSD BUY';
