import type { PositionPrices } from '../../src/features/tools/positions/positionLevels';

/** A long position risking 1.0 of price to make 1.5, and the short position that mirrors it. */
export const LONG_POSITION: PositionPrices = { side: 'long', entry: 100, stop: 99, target: 101.5 };
export const SHORT_POSITION: PositionPrices = { side: 'short', entry: 100, stop: 101, target: 98 };
