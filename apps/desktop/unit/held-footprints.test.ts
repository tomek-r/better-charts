import { expect, test } from 'vitest';
import type {
  BarFootprint,
  ChartFootprintRow,
} from '../src/features/chart/engine/barStyle/volumeFootprint/footprintData';
import { HeldFootprints, type FootprintDraws } from '../src/features/chart/engine/surface/heldFootprints';

/** One M5 bar's length, which spaces the bars the tests publish footprints for. */
const BAR_INTERVAL_MS = 300_000;
/** The bars the tests publish footprints for, oldest first: A, B and the forming bar C after them. */
const BAR_A_MS = 1_710_000_000_000;
const BAR_B_MS = BAR_A_MS + BAR_INTERVAL_MS;
const BAR_C_MS = BAR_B_MS + BAR_INTERVAL_MS;

/** One footprint of the bar opening at `openMs`, whose single row traded `volume` on both sides. */
function footprintAt(openMs: number, volume: number): BarFootprint {
  const row: ChartFootprintRow = {
    row: 0,
    downPrice: 1.0852,
    upPrice: 1.0854,
    buyVolume: volume,
    sellVolume: volume,
    buyTrades: volume,
    sellTrades: volume,
    buyImbalance: false,
    sellImbalance: false,
  };
  return {
    openMs,
    rows: [row],
    buyVolume: volume,
    sellVolume: volume,
    buyTrades: volume,
    sellTrades: volume,
    poc: 0,
    vah: 0,
    val: 0,
    volume: 'real',
  };
}

/** The footprints a series holds, keyed by the bar each of them belongs to. */
type HeldMap = Map<number, BarFootprint>;

/** The map a series holds `footprints` in. */
function mapOf(...footprints: BarFootprint[]): HeldMap {
  return new Map(footprints.map((footprint): [number, BarFootprint] => [footprint.openMs, footprint]));
}

/**
 * The bar style series as the tests read it: a map keyed by bar, which a whole set replaces and a forming read
 * gives one bar of, beside the writes that reached it.
 */
function fakeSeries() {
  const held: HeldMap = new Map();
  const drawnSets: (readonly BarFootprint[])[] = [];
  const drawnForming: BarFootprint[] = [];
  const draws: FootprintDraws = {
    footprints: (footprints) => {
      held.clear();
      for (const footprint of footprints) {
        held.set(footprint.openMs, footprint);
      }
      drawnSets.push(footprints);
    },
    formingFootprint: (footprint) => {
      held.set(footprint.openMs, footprint);
      drawnForming.push(footprint);
    },
  };
  return { held, drawnSets, drawnForming, draws };
}

/** A hidden series that took the whole set of bar A and then a forming footprint of bar B. */
function hiddenSeriesHoldingSetAndForming() {
  const series = fakeSeries();
  const footprints = new HeldFootprints(series.draws);
  footprints.setVisible(false);
  footprints.footprints([footprintAt(BAR_A_MS, 100)]);
  footprints.formingFootprint(footprintAt(BAR_B_MS, 200));
  return { series, footprints };
}

/** A hidden series that took one whole set holding a footprint of bars A and B. */
function hiddenSeriesHoldingBarsAAndB() {
  const series = fakeSeries();
  const footprints = new HeldFootprints(series.draws);
  footprints.setVisible(false);
  footprints.footprints([footprintAt(BAR_A_MS, 100), footprintAt(BAR_B_MS, 100)]);
  return { series, footprints };
}

test('a visible chart draws every footprint at once', () => {
  const series = fakeSeries();
  const footprints = new HeldFootprints(series.draws);
  const older = footprintAt(BAR_A_MS, 100);
  const newest = footprintAt(BAR_B_MS, 200);
  const forming = footprintAt(BAR_B_MS, 300);

  footprints.footprints([older, newest]);
  footprints.formingFootprint(forming);

  expect(series.drawnSets).toEqual([[older, newest]]);
  expect(series.drawnForming).toEqual([forming]);
  expect(series.held).toEqual(mapOf(older, forming));
});

test('a hidden chart draws nothing and holds the whole set and the forming bars', () => {
  const { series } = hiddenSeriesHoldingSetAndForming();

  expect(series.drawnSets).toEqual([]);
  expect(series.drawnForming).toEqual([]);
  expect(series.held.size).toBe(0);
});

test('a whole set replaces the set and the forming footprints held before it', () => {
  const { series, footprints } = hiddenSeriesHoldingBarsAAndB();
  footprints.formingFootprint(footprintAt(BAR_B_MS, 150));
  const replaced = footprintAt(BAR_A_MS, 200);

  footprints.footprints([replaced]);
  footprints.setVisible(true);

  expect(series.drawnSets).toEqual([[replaced]]);
  expect(series.drawnForming).toEqual([]);
  expect(series.held).toEqual(mapOf(replaced));
});

test('a forming footprint replaces the held one of its bar and keeps the other bars', () => {
  const series = fakeSeries();
  const footprints = new HeldFootprints(series.draws);
  footprints.setVisible(false);
  const older = footprintAt(BAR_A_MS, 100);
  footprints.footprints([older, footprintAt(BAR_B_MS, 100)]);
  footprints.formingFootprint(footprintAt(BAR_B_MS, 200));
  const newest = footprintAt(BAR_B_MS, 300);

  footprints.formingFootprint(newest);
  footprints.setVisible(true);

  expect(series.held).toEqual(mapOf(older, newest));
});

test('an empty set draws at once and drops every footprint held', () => {
  const { series, footprints } = hiddenSeriesHoldingSetAndForming();

  footprints.footprints([]);
  footprints.setVisible(true);

  expect(series.drawnSets).toEqual([[]]);
  expect(series.drawnForming).toEqual([]);
  expect(series.held.size).toBe(0);
});

test('a held set and the forming footprints after it draw as one whole set', () => {
  const { series, footprints } = hiddenSeriesHoldingBarsAAndB();
  const older = footprintAt(BAR_A_MS, 200);
  const newest = footprintAt(BAR_B_MS, 300);
  footprints.formingFootprint(older);
  footprints.formingFootprint(newest);

  footprints.setVisible(true);

  expect(series.drawnSets).toHaveLength(1);
  expect(series.drawnForming).toEqual([]);
  expect(series.held).toEqual(mapOf(older, newest));
});

test('forming footprints held alone draw one by one in the order their bars first arrived', () => {
  const series = fakeSeries();
  const footprints = new HeldFootprints(series.draws);
  footprints.setVisible(false);
  footprints.formingFootprint(footprintAt(BAR_B_MS, 100));
  const older = footprintAt(BAR_A_MS, 200);
  footprints.formingFootprint(older);
  const newest = footprintAt(BAR_B_MS, 300);
  footprints.formingFootprint(newest);

  footprints.setVisible(true);
  footprints.setVisible(true);

  expect(series.drawnSets).toEqual([]);
  expect(series.drawnForming).toEqual([newest, older]);
  expect(series.held).toEqual(mapOf(older, newest));
});

/** Feeds one instance the writes a window read and the forming bars after it make. */
function feedWindowAndForming(footprints: HeldFootprints): void {
  footprints.footprints([footprintAt(BAR_A_MS, 100), footprintAt(BAR_B_MS, 100)]);
  footprints.formingFootprint(footprintAt(BAR_A_MS, 200));
  footprints.formingFootprint(footprintAt(BAR_A_MS, 300));
  footprints.formingFootprint(footprintAt(BAR_B_MS, 400));
  footprints.footprints([footprintAt(BAR_A_MS, 500), footprintAt(BAR_B_MS, 600)]);
  footprints.formingFootprint(footprintAt(BAR_C_MS, 700));
}

/** Feeds one instance the forming reads a hidden tab receives, three bars in turn and the first one again. */
function feedFormingOnly(footprints: HeldFootprints): void {
  footprints.formingFootprint(footprintAt(BAR_A_MS, 100));
  footprints.formingFootprint(footprintAt(BAR_A_MS, 200));
  footprints.formingFootprint(footprintAt(BAR_B_MS, 300));
  footprints.formingFootprint(footprintAt(BAR_C_MS, 400));
  footprints.formingFootprint(footprintAt(BAR_A_MS, 500));
}

/** The footprints an always visible chart holds after `feed`, beside those of a chart hidden for it and shown. */
function heldAfterReturn(feed: (footprints: HeldFootprints) => void): { visible: HeldMap; returned: HeldMap } {
  const alwaysVisible = fakeSeries();
  const catchingUp = fakeSeries();
  const shown = new HeldFootprints(alwaysVisible.draws);
  const hidden = new HeldFootprints(catchingUp.draws);
  hidden.setVisible(false);

  feed(shown);
  feed(hidden);
  hidden.setVisible(true);

  return { visible: alwaysVisible.held, returned: catchingUp.held };
}

test('a chart hidden through a window read returns with the footprints a visible chart holds', () => {
  const { visible, returned } = heldAfterReturn(feedWindowAndForming);

  expect(returned).toEqual(visible);
  expect(returned.size).toBe(3);
});

test('a chart hidden through forming reads returns with the footprints a visible chart holds', () => {
  const { visible, returned } = heldAfterReturn(feedFormingOnly);

  expect(returned).toEqual(visible);
  expect(returned.size).toBe(3);
});
