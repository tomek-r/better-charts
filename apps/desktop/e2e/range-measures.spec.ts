import { expect, test } from '@playwright/test';
import type { GeometricDrawingContext } from '../src/features/tools/geometry/pointDrawingTool';
import { durationText } from '../src/features/tools/lines/lineStats';
import {
  dateRangeTexts,
  priceRangeText,
  showBarsRange,
  showDateTimeRange,
  showPercentRange,
  showPriceRange,
  showTicksRange,
  showVolume,
} from '../src/features/tools/measurers/rangeMeasures';

/**
 * The rows a range's card shows, written by hand: ten loaded M1 bars from 1_020 s where slot n holds 2 ** n
 * ticks, so a summed window tells a total that includes its end bars from one that does not.
 */

/** The typographic minus a backwards measure carries, as the card shows it. */
const MINUS = '\u2212';

const FIRST_BAR_SECONDS = 1_020;
const BAR_SECONDS = 60;
const MS_PER_SECOND = 1_000;

/** Slot n of the loaded series holds this many ticks: every bar doubles the one before it. */
const BAR_TICKS = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512];

/** Slots no loaded bar covers: before the first loaded bar, and past the tenth. */
const BEFORE_HISTORY_SLOT = -2;
const PAST_HISTORY_SLOT = 12;
const PAST_HISTORY_END_SLOT = 15;

/** The slots of a forward range, and the prices its two ends sit at. */
const EARLIER_SLOT = 2;
const NEXT_SLOT = 3;
const LATER_SLOT = 5;
const OPENING_PRICE = 1.1;
const CLOSING_PRICE = 1.4;

/** A quote as the app holds it, with its bid and its ask. */
interface Quote {
  readonly bid: string;
  readonly ask: string;
}

/**
 * A quote written with one decimal on both sides. No pane reads a price with fewer than two decimals, so a
 * change of 0.3 between two ends reads '0.30' and counts as 30 ticks while the symbol names no tick size.
 */
const ONE_DECIMAL_QUOTE: Quote = { bid: '1.1', ask: '1.2' };

/** The tick size a symbol names: twenty-five of the quote's two-decimal price steps. */
const SYMBOL_TICK_SIZE = '0.25';

/** How long the earlier and the later slot are apart: three M1 bars. */
const THREE_MINUTES_MS = 180_000;

/** One end of a range: the instant its slot lies at, and the price it was drawn at. */
interface RangeEnd {
  readonly timeMs: number;
  readonly price: number;
}

/** A range end at a bar slot, at the opening price unless a case names its own. */
function endAt(slot: number, price = OPENING_PRICE): RangeEnd {
  return { timeMs: (FIRST_BAR_SECONDS + slot * BAR_SECONDS) * MS_PER_SECOND, price };
}

/** The host a range measures against: the ten loaded bars, the quote's decimals and the symbol's tick size. */
function hostOf(quote: Quote | undefined, tickSize?: string): unknown {
  const bars = BAR_TICKS.map((volume, slot) => ({ time: FIRST_BAR_SECONDS + slot * BAR_SECONDS, volume }));
  return {
    barSeries: { bars, timeframe: 'M1', intervalSeconds: BAR_SECONDS },
    currentMarket: {
      quote: () => quote,
      instrument: () => (tickSize === undefined ? undefined : { tickSize }),
    },
  };
}

/** A range context with the named switches on and every other switch off. */
function rangeContextOf(
  anchors: readonly RangeEnd[],
  switches: readonly string[],
  quote?: Quote,
  tickSize?: string,
): GeometricDrawingContext {
  const settings = Object.fromEntries(switches.map((id): [string, boolean] => [id, true]));
  return { host: hostOf(quote, tickSize), anchors, settings } as unknown as GeometricDrawingContext;
}

/** The range from the earlier slot to the later one, whose second end sits at the closing price. */
function forwardRange(switches: readonly string[], quote?: Quote, tickSize?: string): GeometricDrawingContext {
  return rangeContextOf([endAt(EARLIER_SLOT), endAt(LATER_SLOT, CLOSING_PRICE)], switches, quote, tickSize);
}

test('a forward price range reads its change, percentage and ticks', () => {
  const range = forwardRange([showPriceRange, showPercentRange, showTicksRange], ONE_DECIMAL_QUOTE);
  expect(priceRangeText(range)).toBe('0.30 (27.27%), 30 ticks');
});

test('a symbol tick size replaces the quote fallback', () => {
  const range = forwardRange([showPriceRange, showPercentRange, showTicksRange], ONE_DECIMAL_QUOTE, SYMBOL_TICK_SIZE);
  expect(priceRangeText(range)).toBe('0.30 (27.27%), 1 ticks');
});

test('a price range without a quote leaves the ticks out', () => {
  const range = forwardRange([showPriceRange, showPercentRange, showTicksRange]);
  expect(priceRangeText(range)).toBe('0.30 (27.27%)');
});

test('each price switch that is off drops its part of the row', () => {
  const quote = ONE_DECIMAL_QUOTE;
  expect(priceRangeText(forwardRange([showPercentRange, showTicksRange], quote))).toBe('27.27%, 30 ticks');
  expect(priceRangeText(forwardRange([showPriceRange, showTicksRange], quote))).toBe('0.30, 30 ticks');
  expect(priceRangeText(forwardRange([showPriceRange, showPercentRange], quote))).toBe('0.30 (27.27%)');
  expect(priceRangeText(forwardRange([], quote))).toBe('');
});

test('a forward date range reads its bars, duration and volume', () => {
  const rows = dateRangeTexts(forwardRange([showBarsRange, showDateTimeRange, showVolume]));
  expect(rows).toEqual([`3 bars, ${durationText(THREE_MINUTES_MS)}`, 'Vol 60']);
});

test('a backwards date range carries the minus before its bars and its duration', () => {
  const backwards = rangeContextOf(
    [endAt(LATER_SLOT, CLOSING_PRICE), endAt(EARLIER_SLOT)],
    [showBarsRange, showDateTimeRange, showVolume],
  );
  const duration = durationText(THREE_MINUTES_MS);
  expect(dateRangeTexts(backwards)).toEqual([`${MINUS}3 bars, ${MINUS}${duration}`, 'Vol 60']);
});

test('each date range switch that is off drops its part of the rows', () => {
  const duration = durationText(THREE_MINUTES_MS);
  expect(dateRangeTexts(forwardRange([showDateTimeRange, showVolume]))).toEqual([duration, 'Vol 60']);
  expect(dateRangeTexts(forwardRange([showBarsRange, showVolume]))).toEqual(['3 bars', 'Vol 60']);
  expect(dateRangeTexts(forwardRange([showBarsRange, showDateTimeRange]))).toEqual([`3 bars, ${duration}`]);
  expect(dateRangeTexts(forwardRange([]))).toEqual([]);
});

test('the volume row adds up both end bars of the range', () => {
  const adjacentBars = rangeContextOf([endAt(EARLIER_SLOT), endAt(NEXT_SLOT)], [showVolume]);
  expect(dateRangeTexts(adjacentBars)).toEqual(['Vol 12']);
});

test('a range past the newest loaded bar shows no volume row', () => {
  const past = rangeContextOf(
    [endAt(PAST_HISTORY_SLOT), endAt(PAST_HISTORY_END_SLOT)],
    [showBarsRange, showDateTimeRange, showVolume],
  );
  expect(dateRangeTexts(past)).toEqual([`3 bars, ${durationText(THREE_MINUTES_MS)}`]);
});

test('a range that starts before the loaded history reads an unknown volume', () => {
  const beforeHistory = rangeContextOf([endAt(BEFORE_HISTORY_SLOT), endAt(NEXT_SLOT)], [showVolume]);
  expect(dateRangeTexts(beforeHistory)).toEqual(['Vol —']);
});
