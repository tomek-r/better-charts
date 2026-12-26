import { expect, test } from '@playwright/test';
import { AggregatedSeries } from '../src/features/bridge/market/aggregatedSeries';
import type { AggregatedInterval } from '../src/shared/bridge/chartIntervalModel';
import type { Candle } from '../src/shared/bridge/types';
import { MS_PER_MINUTE } from '../src/shared/time/units';

/** The seven-minute interval these rules are written for: blocks of seven M1 minutes on each day's grid. */
const SEVEN_MINUTE_BLOCKS: AggregatedInterval = {
  kind: 'aggregated',
  code: 'M7',
  unit: 'M',
  count: 7,
  base: 'M1',
};

/** Midnight UTC of 2024-01-10, the day the minute blocks of these rules count from. */
const DAY_START_MS = Date.UTC(2024, 0, 10);

/** The M1 candle opening `minute` minutes after midnight, its prices 100 + minute and one unit either side. */
const minuteCandle = (minute: number): Candle => {
  const open = 100 + minute;
  return {
    timeMs: DAY_START_MS + minute * MS_PER_MINUTE,
    open: `${open}.00`,
    high: `${open + 1}.00`,
    low: `${open - 1}.00`,
    close: `${open}.75`,
    tickVolume: 10 + minute,
    spread: 1,
    realVolume: 0,
  };
};

/** The M1 candles of the minutes `first` through `last`, oldest first, as a window or page sends them. */
const minuteCandles = (first: number, last: number): Candle[] => {
  const minutes = Array.from({ length: last - first + 1 }, (_, step) => first + step);
  return minutes.map(minuteCandle);
};

/** The five fields of an aggregated candle these rules pin, each counted by hand from its base candles. */
interface PinnedFields {
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
  readonly tickVolume: number;
}

/** The aggregated M7 candle of the block opening `minute` minutes after midnight, its pinned fields written out. */
const blockCandle = (minute: number, fields: PinnedFields): Candle => ({
  timeMs: DAY_START_MS + minute * MS_PER_MINUTE,
  open: fields.open,
  high: fields.high,
  low: fields.low,
  close: fields.close,
  tickVolume: fields.tickVolume,
  spread: 1,
  realVolume: 0,
});

/** The whole 00:00 block of minutes 0 through 6: its open, highest high, lowest low, close and volume. */
const MINUTES_0_TO_6_BLOCK = blockCandle(0, {
  open: '100.00',
  high: '107.00',
  low: '99.00',
  close: '106.75',
  tickVolume: 91,
});

/** The whole 00:00 block of minutes 0 through 2, the page the fresh-series rules are given. */
const MINUTES_0_TO_2_BLOCK = blockCandle(0, {
  open: '100.00',
  high: '103.00',
  low: '99.00',
  close: '102.75',
  tickVolume: 33,
});

/** The whole 00:07 block of minutes 7 through 13, its open, highest high, lowest low, close and volume. */
const MINUTES_7_TO_13_BLOCK = blockCandle(7, {
  open: '107.00',
  high: '114.00',
  low: '106.00',
  close: '113.75',
  tickVolume: 140,
});

/** The whole 00:14 block of minutes 14 through 20, its open, highest high, lowest low, close and volume. */
const MINUTES_14_TO_20_BLOCK = blockCandle(14, {
  open: '114.00',
  high: '121.00',
  low: '113.00',
  close: '120.75',
  tickVolume: 189,
});

test('a fresh series draws the whole older page it is given', () => {
  const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
  // Nothing is drawn yet, so the whole page counts as older and its complete 00:00 block is drawn.
  expect(series.olderPage(minuteCandles(0, 2))).toEqual([MINUTES_0_TO_2_BLOCK]);
});

test('a live minute after a prepended page rebuilds that block from the minute alone', () => {
  const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
  expect(series.olderPage(minuteCandles(0, 2))).toEqual([MINUTES_0_TO_2_BLOCK]);
  // No window named a forming block, so the live minute is the block's only base candle.
  expect(series.live(minuteCandle(0))).toEqual(
    blockCandle(0, { open: '100.00', high: '101.00', low: '99.00', close: '100.75', tickVolume: 10 }),
  );
});

test('a window whose minutes all fall in one partial block draws that block', () => {
  const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
  // 00:01 through 00:03: the 00:00 block opened before the window, and it is the window's only block.
  expect(series.window(minuteCandles(1, 3))).toEqual([
    blockCandle(0, { open: '101.00', high: '104.00', low: '100.00', close: '103.75', tickVolume: 36 }),
  ]);
});

test('a window held back to one block holds nothing for the older page to complete', () => {
  const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
  // 00:08 through 00:10 are the first minutes of the 00:07 block, which no earlier base candle can complete.
  expect(series.window(minuteCandles(8, 10))).toEqual([
    blockCandle(7, { open: '108.00', high: '111.00', low: '107.00', close: '110.75', tickVolume: 57 }),
  ]);
  expect(series.olderPage(minuteCandles(0, 6))).toEqual([MINUTES_0_TO_6_BLOCK]);
});

test('a window opening on a block start draws every block it spans and holds none back', () => {
  const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
  // 00:07 through 00:20 opens the 00:07 block, so no base candle of it is missing and both blocks draw.
  expect(series.window(minuteCandles(7, 20))).toEqual([MINUTES_7_TO_13_BLOCK, MINUTES_14_TO_20_BLOCK]);
  // Nothing was held back, so the page before counts each of its minutes once.
  expect(series.olderPage(minuteCandles(0, 6))).toEqual([MINUTES_0_TO_6_BLOCK]);
});

test('an empty window draws nothing', () => {
  const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
  expect(series.window([])).toEqual([]);
});

test('an empty window forgets the blocks it drew and the minutes it held back', () => {
  const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
  // 00:03 through 00:20 draws the 00:07 and 00:14 blocks and holds minutes 00:03 to 00:06 back.
  series.window(minuteCandles(3, 20));
  expect(series.window([])).toEqual([]);
  // Neither the drawn blocks nor the held minutes survive, so 00:00 through 00:06 count once each.
  expect(series.olderPage(minuteCandles(0, 6))).toEqual([MINUTES_0_TO_6_BLOCK]);
});

test('an empty page on a fresh series draws nothing', () => {
  const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
  // Nothing is drawn and nothing is held, so the empty page has no oldest block to complete or to hold.
  expect(series.olderPage([])).toEqual([]);
});

test('an older page keeps only the base candles older than the oldest drawn block', () => {
  const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
  // 00:03 through 00:20 draws the 00:07 and 00:14 blocks; of 00:00 through 00:09 only 00:00 to 00:06 are older.
  series.window(minuteCandles(3, 20));
  // The page repeats the held minutes 00:03 to 00:06, so the block counts minute 00:06 twice.
  expect(series.olderPage(minuteCandles(0, 9))).toEqual([
    blockCandle(0, { open: '100.00', high: '107.00', low: '99.00', close: '106.75', tickVolume: 107 }),
  ]);
});

test('the same older page adds nothing once its block is drawn', () => {
  const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
  series.window(minuteCandles(3, 20));
  // The page completes the held 00:00 block; asked again, it holds nothing older than that block.
  expect(series.olderPage(minuteCandles(0, 2))).toEqual([MINUTES_0_TO_6_BLOCK]);
  expect(series.olderPage(minuteCandles(0, 2))).toEqual([]);
});

test('an older page that opens its block lets go of the base it held for the block before', () => {
  const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
  // 00:10 through 00:17 holds minutes 00:10 to 00:13 back and draws the whole 00:14 block.
  expect(series.window(minuteCandles(10, 17))).toEqual([
    blockCandle(14, { open: '114.00', high: '118.00', low: '113.00', close: '117.75', tickVolume: 102 }),
  ]);
  // The page opens the 00:07 block, which the held minutes 00:10 to 00:13 complete.
  expect(series.olderPage(minuteCandles(7, 9))).toEqual([
    blockCandle(7, { open: '107.00', high: '114.00', low: '106.00', close: '113.75', tickVolume: 140 }),
  ]);
  // Those held minutes are gone, so the 00:00 block holds each of its minutes once.
  expect(series.olderPage(minuteCandles(0, 6))).toEqual([MINUTES_0_TO_6_BLOCK]);
});

test('a live minute of the forming block is folded into the base candles the window gave it', () => {
  const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
  // 00:03 through 00:20 draws the 00:07 and 00:14 blocks, the 00:14 one being the forming block.
  series.window(minuteCandles(3, 20));
  // The 00:14 block is rebuilt from all seven of its base minutes, not from the live minute alone.
  expect(series.live(minuteCandle(20))).toEqual(
    blockCandle(14, { open: '114.00', high: '121.00', low: '113.00', close: '120.75', tickVolume: 189 }),
  );
});

/** A series whose drawn block came from an older page, so the forming base is still the empty default. */
interface PreparedSeries {
  readonly name: string;
  readonly prepare: (series: AggregatedSeries) => void;
}

/** The ways a series reaches a drawn block without a window ever naming its forming base. */
const SERIES_WITHOUT_FORMING_BASE: readonly PreparedSeries[] = [
  { name: 'drawn after an empty window', prepare: (series) => series.window([]) },
  {
    name: 'drawn after a reset',
    prepare: (series) => {
      series.window(minuteCandles(3, 20));
      series.reset();
    },
  },
];

for (const { name, prepare } of SERIES_WITHOUT_FORMING_BASE) {
  test(`a block ${name} is rebuilt from its live minute alone`, () => {
    const series = new AggregatedSeries(SEVEN_MINUTE_BLOCKS);
    prepare(series);
    expect(series.olderPage(minuteCandles(0, 2))).toEqual([MINUTES_0_TO_2_BLOCK]);
    expect(series.live(minuteCandle(1))).toEqual(
      blockCandle(0, { open: '101.00', high: '102.00', low: '100.00', close: '101.75', tickVolume: 11 }),
    );
  });
}
