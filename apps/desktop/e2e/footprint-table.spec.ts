import { expect, test } from '@playwright/test';
import type {
  BarFootprint,
  ChartFootprintRow,
} from '../src/features/chart/engine/barStyle/volumeFootprint/footprintData';
import type { FootprintValues } from '../src/features/chart/engine/barStyle/volumeFootprint/footprintModes';
import {
  footprintTableColumns,
  type FootprintTableSource,
} from '../src/features/chart/engine/barStyle/volumeFootprint/footprintTable';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import { SECONDS_PER_DAY } from '../src/shared/time/units';

/**
 * What the footprint summary table writes for each bar the chart shows. Every number below is hand-computed from a
 * ladder of half-high rows starting at 10, which is exact in binary, so a price lands on the decimals it is written
 * with. The table finds a bar's footprint by the bar's open time in whole seconds, which is how the fixture keys it.
 */

/** The row height of the fixture ladder and the down price its lowest row starts at. */
const ROW_HEIGHT = 0.5;
const LOWEST_DOWN_PRICE = 10;
/** The decimals the table writes prices with, which the ladder's halves land on exactly. */
const PRICE_DIGITS = 2;
/** The prices every fixture bar spans, which only the range row reads. */
const BAR_LOW = 9.5;
const BAR_HIGH = 11.5;
/** The seconds the fixture's minute bars stand apart, and the two values the fixture counts. */
const MINUTE_BARS = 60;
const VOLUME_VALUES: FootprintValues = 'volume';
const TRADE_COUNT_VALUES: FootprintValues = 'tradeCount';
/** The instant the fixture's footprints opened at, in milliseconds, which the table never reads. */
const OPEN_MS = 1_700_000_000_000;

/** The volume and the trade count one side of a fixture row took. */
interface SideFigures {
  readonly volume: number;
  readonly trades: number;
}

/** A side whose volumes and trade counts are the same, which a test that counts only one of them reads. */
function traded(figures: number): SideFigures {
  return { volume: figures, trades: figures };
}

/** The open time of a fixture bar, in seconds: `offsetSeconds` past the start of the broker day `day`. */
function openTime(day: number, offsetSeconds: number): number {
  return day * SECONDS_PER_DAY + offsetSeconds;
}

/** One row of the ladder at `rowNumber`, half above the price before it, with what each side took in it. */
function ladderRow(rowNumber: number, buy: SideFigures, sell: SideFigures): ChartFootprintRow {
  const downPrice = LOWEST_DOWN_PRICE + rowNumber * ROW_HEIGHT;
  return {
    row: rowNumber,
    downPrice,
    upPrice: downPrice + ROW_HEIGHT,
    buyVolume: buy.volume,
    sellVolume: sell.volume,
    buyTrades: buy.trades,
    sellTrades: sell.trades,
    buyImbalance: false,
    sellImbalance: false,
  };
}

/** The figures of a row a bar's own sums add up. */
type RowFigure = 'buyVolume' | 'sellVolume' | 'buyTrades' | 'sellTrades';

/** One bar sum: one figure added up over the rows. */
function rowSum(rows: readonly ChartFootprintRow[], figure: RowFigure): number {
  return rows.reduce((total, chartRow) => total + chartRow[figure], 0);
}

/** One bar's footprint over `rows`, with its POC named by row number and each of its sums added up from them. */
function footprint(rows: readonly ChartFootprintRow[], poc: number | null): BarFootprint {
  return {
    openMs: OPEN_MS,
    rows: [...rows],
    buyVolume: rowSum(rows, 'buyVolume'),
    sellVolume: rowSum(rows, 'sellVolume'),
    buyTrades: rowSum(rows, 'buyTrades'),
    sellTrades: rowSum(rows, 'sellTrades'),
    poc,
    vah: null,
    val: null,
    volume: 'real',
  };
}

/** One bar of the series the table reads, and the footprint it traded, or none. */
interface FixtureBar {
  readonly time: number;
  readonly footprint: BarFootprint | null;
}

/** One fixture bar at `time`, which spans the prices every fixture bar spans. */
function fixtureBar(time: number, barFootprint: BarFootprint | null): FixtureBar {
  return { time, footprint: barFootprint };
}

/** One bar `offsetSeconds` into `day`, whose footprint is one ladder row with what each side took in it. */
function minuteBar(day: number, offsetSeconds: number, buy: number, sell: number): FixtureBar {
  return fixtureBar(openTime(day, offsetSeconds), footprint([ladderRow(0, traded(buy), traded(sell))], 0));
}

/** The chart bar itself, whose open, close and volume the table never reads. */
function renderBarOf(bar: FixtureBar): RenderBar {
  return { time: bar.time, open: BAR_LOW, high: BAR_HIGH, low: BAR_LOW, close: BAR_HIGH, volume: 0 };
}

/** The table source of a run of fixture bars, keyed by each bar's open time in seconds. */
function tableSource(
  bars: readonly FixtureBar[],
  values: FootprintValues,
  intervalSeconds: number,
): FootprintTableSource {
  const footprints = new Map<number, BarFootprint>();
  for (const bar of bars) {
    if (bar.footprint !== null) {
      footprints.set(bar.time, bar.footprint);
    }
  }
  return {
    bars: bars.map(renderBarOf),
    footprintOf: (barTime) => footprints.get(barTime),
    values,
    priceDigits: PRICE_DIGITS,
    intervalSeconds,
  };
}

/** A run of the table's columns, named by the index of its first and last bar. */
interface BarSpan {
  readonly from: number;
  readonly to: number;
}

/** The session sum cells the table writes for the bars of `span`, counted in volume over minute bars. */
function sessionTexts(bars: readonly FixtureBar[], span: BarSpan) {
  const source = tableSource(bars, VOLUME_VALUES, MINUTE_BARS);
  return footprintTableColumns(source, span).map((column) => column.cells?.sessionDelta);
}

/** One session sum cell the table writes: its text and the tone that text carries. */
type SessionSumCell = NonNullable<ReturnType<typeof sessionTexts>[number]>;

/** The dash cell a session sum writes on a day it has no figure for. */
const SESSION_DASH_CELL: SessionSumCell = { text: '—', tone: 'neutral' };

/**
 * The session sum cells of the given signed figures: a rise in the up tone, a fall in the down tone signed with a
 * minus, a null the dash the table writes for that day, and an undefined no cell at all, for a bar whose cells the
 * table could not write.
 */
function sessionCells(...figures: readonly (number | null | undefined)[]): (SessionSumCell | undefined)[] {
  return figures.map((figure) => {
    if (figure === undefined) {
      return undefined;
    }
    if (figure === null) {
      return SESSION_DASH_CELL;
    }
    if (figure === 0) {
      return { text: '0', tone: 'neutral' };
    }
    if (figure > 0) {
      return { text: `${figure}`, tone: 'up' };
    }
    return { text: `−${Math.abs(figure)}`, tone: 'down' };
  });
}

/** The two bars day 3 opens with, which the day-start test and the clamping test both read. */
const DAY_THREE_OPENING_BARS: readonly FixtureBar[] = [minuteBar(3, 0, 600, 500), minuteBar(3, 60, 700, 500)];

/**
 * The bar day 2 opens with, which is what makes day 3 known to start whole, then the two bars day 3 opens with,
 * which the session sum tests read as the start of the day.
 */
const EARLIER_DAY_THEN_DAY_THREE_OPENING_BARS: readonly FixtureBar[] = [
  minuteBar(2, 0, 600, 400),
  ...DAY_THREE_OPENING_BARS,
];

test('every row of one bar is written from its own sides', () => {
  // The busiest row is the lowest, so the POC sits at the middle of the half from 10 up to 10.5.
  const heaviestBar = footprint([ladderRow(0, traded(600), traded(200)), ladderRow(1, traded(100), traded(300))], 0);
  const bars = [minuteBar(2, 0, 300, 200), minuteBar(3, 0, 600, 400), fixtureBar(openTime(3, 60), heaviestBar)];
  const source = tableSource(bars, VOLUME_VALUES, MINUTE_BARS);

  const cells = footprintTableColumns(source, { from: 2, to: 2 })[0]?.cells;

  expect(cells).toEqual({
    volume: { text: '1.2K', tone: 'neutral' },
    volumeChange: { text: '+20.0%', tone: 'up' },
    buy: { text: '700', tone: 'up' },
    buyShare: { text: '58.3%', tone: 'up' },
    sell: { text: '500', tone: 'down' },
    sellShare: { text: '41.7%', tone: 'down' },
    delta: { text: '200', tone: 'up' },
    deltaShare: { text: '16.7%', tone: 'up' },
    sessionDelta: { text: '400', tone: 'up' },
    poc: { text: '10.25', tone: 'neutral' },
    range: { text: '2.00', tone: 'neutral' },
  });
});

test('the table counts trades instead of volume when its values say so', () => {
  const trades = footprint([ladderRow(0, { volume: 600, trades: 6 }, { volume: 200, trades: 9 })], 0);
  const source = tableSource([fixtureBar(openTime(3, 0), trades)], TRADE_COUNT_VALUES, MINUTE_BARS);

  const cells = footprintTableColumns(source, { from: 0, to: 0 })[0]?.cells;

  expect(cells?.volume).toEqual({ text: '15', tone: 'neutral' });
  expect(cells?.buy).toEqual({ text: '6', tone: 'up' });
  expect(cells?.sell).toEqual({ text: '9', tone: 'down' });
  expect(cells?.buyShare).toEqual({ text: '40.0%', tone: 'up' });
  expect(cells?.sellShare).toEqual({ text: '60.0%', tone: 'down' });
  expect(cells?.delta).toEqual({ text: '−3', tone: 'down' });
  expect(cells?.deltaShare).toEqual({ text: '−20.0%', tone: 'down' });
  expect(cells?.volumeChange).toEqual({ text: '—', tone: 'neutral' });
  expect(cells?.sessionDelta).toEqual(SESSION_DASH_CELL);
});

test('a bar that traded nothing writes dashes and makes the next change a dash', () => {
  const bars = [minuteBar(3, 0, 500, 0), minuteBar(3, 60, 0, 0), minuteBar(3, 120, 300, 0)];
  const source = tableSource(bars, VOLUME_VALUES, MINUTE_BARS);

  const columns = footprintTableColumns(source, { from: 1, to: 2 });

  expect(columns[0]?.cells).toEqual({
    volume: { text: '0', tone: 'neutral' },
    volumeChange: { text: '−100.0%', tone: 'down' },
    buy: { text: '0', tone: 'up' },
    buyShare: { text: '—', tone: 'neutral' },
    sell: { text: '0', tone: 'down' },
    sellShare: { text: '—', tone: 'neutral' },
    delta: { text: '0', tone: 'neutral' },
    deltaShare: { text: '—', tone: 'neutral' },
    sessionDelta: { text: '—', tone: 'neutral' },
    poc: { text: '10.25', tone: 'neutral' },
    range: { text: '2.00', tone: 'neutral' },
  });
  expect(columns[1]?.cells?.volumeChange).toEqual({ text: '—', tone: 'neutral' });
});

test('a bar without a footprint has no cells and makes the next change a dash', () => {
  const bars = [minuteBar(3, 0, 400, 600), fixtureBar(openTime(3, 60), null), minuteBar(3, 120, 400, 600)];
  const source = tableSource(bars, VOLUME_VALUES, MINUTE_BARS);

  const columns = footprintTableColumns(source, { from: 0, to: 2 });

  expect(columns[1]).toEqual({ index: 1, cells: null });
  expect(columns[2]?.cells?.volumeChange).toEqual({ text: '—', tone: 'neutral' });
  expect(columns[2]?.cells?.volume).toEqual({ text: '1K', tone: 'neutral' });
});

test('the session sum adds the bars of the day and starts afresh on the next day', () => {
  const bars = [...EARLIER_DAY_THEN_DAY_THREE_OPENING_BARS, minuteBar(3, 120, 300, 700), minuteBar(4, 0, 500, 450)];

  expect(sessionTexts(bars, { from: 1, to: 4 })).toEqual(sessionCells(100, 300, -100, 50));
});

test('a day cut by the start of the loaded bars writes a dash through the whole day', () => {
  expect(sessionTexts(DAY_THREE_OPENING_BARS, { from: 1, to: 1 })).toEqual(sessionCells(null));
});

test('a bar without a footprint breaks the session sum until the next day starts afresh', () => {
  const bars = [
    minuteBar(2, 0, 600, 400),
    minuteBar(3, 0, 600, 500),
    fixtureBar(openTime(3, 60), null),
    minuteBar(3, 120, 700, 500),
    minuteBar(4, 0, 500, 450),
  ];

  expect(sessionTexts(bars, { from: 1, to: 4 })).toEqual(sessionCells(100, undefined, null, 50));
});

test('a span that starts mid-day still sums the day from its first bar', () => {
  const bars = [...EARLIER_DAY_THEN_DAY_THREE_OPENING_BARS, minuteBar(3, 120, 500, 600)];

  expect(sessionTexts(bars, { from: 2, to: 3 })).toEqual(sessionCells(300, 200));
});

test('a bar a day long is its own session, so its session sum is its own delta', () => {
  const bars = [minuteBar(3, 0, 600, 500), minuteBar(4, 0, 700, 500)];
  const source = tableSource(bars, VOLUME_VALUES, SECONDS_PER_DAY);

  const sessions = footprintTableColumns(source, { from: 0, to: 1 }).map((column) => column.cells?.sessionDelta);

  expect(sessions).toEqual(sessionCells(100, 200));
});

test('buys of 0.1 and 0.2 against a sell of 0.3 over a day write a zero session sum', () => {
  const bars = [
    // An earlier day makes the day the buys and the sell fall in known to start whole.
    minuteBar(2, 0, 600, 400),
    minuteBar(3, 0, 0.1, 0.3),
    minuteBar(3, 60, 0.2, 0),
  ];

  expect(sessionTexts(bars, { from: 2, to: 2 })).toEqual(sessionCells(0));
});

test('a POC that names no row of the bar is a dash', () => {
  const rows = [ladderRow(0, traded(600), traded(500))];
  const bars = [fixtureBar(openTime(3, 0), footprint(rows, 7)), fixtureBar(openTime(3, 60), footprint(rows, null))];
  const source = tableSource(bars, VOLUME_VALUES, MINUTE_BARS);

  const pocs = footprintTableColumns(source, { from: 0, to: 1 }).map((column) => column.cells?.poc);

  expect(pocs).toEqual([
    { text: '—', tone: 'neutral' },
    { text: '—', tone: 'neutral' },
  ]);
});

test('a change that rounds to nothing is written as a plain zero', () => {
  const bars = [minuteBar(3, 0, 300, 200), minuteBar(3, 60, 300, 200)];
  const source = tableSource(bars, VOLUME_VALUES, MINUTE_BARS);

  const change = footprintTableColumns(source, { from: 1, to: 1 })[0]?.cells?.volumeChange;

  expect(change).toEqual({ text: '0.0%', tone: 'neutral' });
});

test('a span reaching past both ends is clamped to the bars there are', () => {
  const source = tableSource(DAY_THREE_OPENING_BARS, VOLUME_VALUES, MINUTE_BARS);

  const columns = footprintTableColumns(source, { from: -3, to: 40 });

  expect(columns.map((column) => column.index)).toEqual([0, 1]);
  expect(footprintTableColumns(source, { from: 2, to: 5 })).toEqual([]);
});
