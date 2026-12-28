// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createChartBridge } from '../src/features/bridge/chartBridge';
import type { LastChartSelection } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import { createSavedBarsPicture, type PreloadedSavedBars } from '../src/features/bridge/savedBars/savedBarsPicture';
import { HistoryViewportMode } from '../src/features/chart/engine/bars/historyViewportMode';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { ReplaceHistoryOptions } from '../src/features/chart/engine/surface/chartHistory';
import type { Candle } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';

/** The account whose saved bars the picture reads. */
const ACCOUNT_KEY = '50123456@Broker-Demo';

/** The window the opening chart asks for, and the picture is drawn for. */
const WINDOW: LastChartSelection = { symbol: 'EURUSD', timeframe: 'M5' };

/**
 * The bars the host cached for that window. The widest price was saved with five decimals, while the
 * first bar's open and low carry none, so the picture's precision follows the widest price of them all.
 */
const SAVED_BARS: readonly Candle[] = [
  {
    timeMs: 1_700_000_000_000,
    open: '1',
    high: '1.08500',
    low: '1',
    close: '1.08500',
    tickVolume: 10,
    spread: 2,
    realVolume: 5,
  },
  {
    timeMs: 1_700_000_300_000,
    open: '1.08',
    high: '1.09000',
    low: '1.08',
    close: '1.09',
    tickVolume: 12,
    spread: 2,
    realVolume: 6,
  },
];

/** One live bar already on the chart, which no picture is drawn over. */
const DRAWN_BAR: RenderBar = { time: 1_700_000_000, open: 1.085, high: 1.09, low: 1.08, close: 1.085, volume: 10 };

/** One thing the picture asked of the chart or of the flag the market reads, in the order it asked it. */
type PictureStep =
  | { call: 'setSymbol'; symbol: string }
  | { call: 'setPricePrecision'; digits: number }
  | { call: 'replaceHistory'; candles: readonly Candle[]; options: ReplaceHistoryOptions | undefined }
  | { call: 'resetView' }
  | { call: 'setSavedBarsShown'; shown: boolean };

/** What the chart holds when the picture is built: nothing drawn yet, bars already drawn, or no controller. */
type ChartPresence = 'empty' | 'drawing' | 'absent';

/** The state one case builds the picture on. */
interface PictureSetup {
  /** The reply the host gives the cached-bars read; the saved bars of the window when omitted. */
  readonly reply?: () => unknown;
  readonly chart?: ChartPresence;
  /** Whether the picture is what the chart draws when the case starts. */
  readonly pictureShown?: boolean;
  /** Optional bars preloaded ahead of mount, handed to the picture target. */
  readonly preloaded?: PreloadedSavedBars;
}

interface PictureRig {
  readonly picture: ReturnType<typeof createSavedBarsPicture>;
  /** Everything the picture asked of the chart and of the flag, in the order it asked. */
  readonly steps: PictureStep[];
  /** Whether the flag reads true now, as the market reads it. */
  savedBarsShown(): boolean;
  /** Runs the picture's show for the window, with the still-wanted answer of the case. */
  show(stillWanted: boolean): Promise<void>;
  /** Runs the picture's clear. */
  clear(): void;
}

/** The host each case runs against. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost();
});

afterEach(() => {
  host.restore();
  vi.restoreAllMocks();
});

/** A chart controller that writes down every call the picture makes on it. */
function recordingChart(steps: PictureStep[], drawn: readonly RenderBar[]): ChartController {
  const record = {
    setSymbol: (symbol: string): void => {
      steps.push({ call: 'setSymbol', symbol });
    },
    setPricePrecision: (digits: number): void => {
      steps.push({ call: 'setPricePrecision', digits });
    },
    replaceHistory: (candles: readonly Candle[], options?: ReplaceHistoryOptions): void => {
      steps.push({ call: 'replaceHistory', candles, options });
    },
    resetView: (): void => {
      steps.push({ call: 'resetView' });
    },
    getData: (): readonly RenderBar[] => drawn,
  };
  return record as unknown as ChartController;
}

/** Builds a picture over the simulated host, logging what it asks of the chart and of the flag. */
function mountPicture({ reply, chart = 'empty', pictureShown = false, preloaded }: PictureSetup = {}): PictureRig {
  host.replies.load_cached_bars = () => (reply ? reply() : SAVED_BARS);
  const steps: PictureStep[] = [];
  let shown = pictureShown;
  const chartTarget: { current: ChartController | null } = {
    current: chart === 'absent' ? null : recordingChart(steps, chart === 'drawing' ? [DRAWN_BAR] : []),
  };
  const preloadedSavedBarsRef = { current: preloaded };
  const picture = createSavedBarsPicture({
    chart: chartTarget,
    chartBridge: createChartBridge(),
    savedBarsShown: () => shown,
    setSavedBarsShown: (next: boolean): void => {
      steps.push({ call: 'setSavedBarsShown', shown: next });
      shown = next;
    },
    preloadedSavedBarsRef,
  });
  return {
    picture,
    steps,
    savedBarsShown: () => shown,
    show: (stillWanted) => picture.show(ACCOUNT_KEY, WINDOW, () => stillWanted),
    clear: () => picture.clear(),
  };
}

/** Asserts the picture asked the chart and the flag for nothing, and left the flag where it found it. */
function expectUntouched(rig: PictureRig, shown: boolean): void {
  expect(rig.steps).toEqual([]);
  expect(rig.savedBarsShown()).toBe(shown);
}

test('show asks the host for the bars saved under the account and window it was given', async () => {
  const rig = mountPicture();

  await rig.show(true);

  expect(host.calls).toEqual([
    {
      command: 'load_cached_bars',
      payload: { accountKey: '50123456@Broker-Demo', symbol: 'EURUSD', interval: 'M5' },
    },
  ]);
});

function expectPaintedSavedBars(rig: PictureRig): void {
  expect(rig.steps).toEqual([
    { call: 'setSymbol', symbol: 'EURUSD' },
    { call: 'setPricePrecision', digits: 5 },
    {
      call: 'replaceHistory',
      candles: SAVED_BARS,
      options: { timeframe: 'M5', viewportMode: HistoryViewportMode.Reset },
    },
    { call: 'resetView' },
    { call: 'setSavedBarsShown', shown: true },
  ]);
  expect(rig.savedBarsShown()).toBe(true);
}

test('show draws the saved bars as the picture, then marks it shown', async () => {
  const rig = mountPicture();

  await rig.show(true);

  expectPaintedSavedBars(rig);
});

/** Every reason `show` has to leave the chart as it found it: each clause of its guard, one at a time. */
const SHOW_SKIP_CASES: readonly { name: string; setup: PictureSetup; stillWanted: boolean }[] = [
  { name: 'the host cached no bars for the window', setup: { reply: () => [] }, stillWanted: true },
  { name: 'the bars are no longer wanted', setup: {}, stillWanted: false },
  { name: 'the chart has no controller yet', setup: { chart: 'absent' }, stillWanted: true },
  { name: 'the chart already draws bars', setup: { chart: 'drawing' }, stillWanted: true },
];

for (const skip of SHOW_SKIP_CASES) {
  test(`show leaves the chart untouched when ${skip.name}`, async () => {
    const rig = mountPicture(skip.setup);

    await rig.show(skip.stillWanted);

    expectUntouched(rig, false);
  });
}

test('show reports an unreadable cache once and leaves the chart untouched', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const failure = new Error('cached bars unreadable');
  const rig = mountPicture({
    reply: () => {
      throw failure;
    },
  });

  await rig.show(true);

  expectUntouched(rig, false);
  expect(warn.mock.calls).toEqual([['Saved chart bars could not be loaded.', failure]]);
});

test('clear empties the chart of the picture and turns the flag off while the picture is what it draws', () => {
  const rig = mountPicture({ pictureShown: true });

  rig.clear();

  expect(rig.steps).toEqual([
    { call: 'setSymbol', symbol: '' },
    { call: 'replaceHistory', candles: [], options: { viewportMode: HistoryViewportMode.Reset } },
    { call: 'setSavedBarsShown', shown: false },
  ]);
  expect(rig.savedBarsShown()).toBe(false);
});

/** Every reason `clear` has to leave the chart as it found it: each clause of its guard, one at a time. */
const CLEAR_SKIP_CASES: readonly { name: string; setup: PictureSetup; shownAfter: boolean }[] = [
  { name: 'the picture is not what the chart draws', setup: { pictureShown: false }, shownAfter: false },
  { name: 'the chart has no controller yet', setup: { pictureShown: true, chart: 'absent' }, shownAfter: true },
];

for (const skip of CLEAR_SKIP_CASES) {
  test(`clear leaves the chart untouched when ${skip.name}`, () => {
    const rig = mountPicture(skip.setup);

    rig.clear();

    expectUntouched(rig, skip.shownAfter);
  });
}

test('the picture hands out its show and clear commands', () => {
  const { picture } = mountPicture();

  expect(Object.keys(picture)).toEqual(['show', 'clear']);
});

test('show consumes matching preloaded bars without re-reading the cache when already painted', async () => {
  const preloaded: PreloadedSavedBars = { accountKey: ACCOUNT_KEY, selection: WINDOW, bars: SAVED_BARS };
  const rig = mountPicture({ chart: 'drawing', pictureShown: true, preloaded });

  await rig.show(true);

  expect(host.calls).toEqual([]);
  expectUntouched(rig, true);
});

test('show paints matching preloaded bars synchronously without calling load_cached_bars', async () => {
  const preloaded: PreloadedSavedBars = { accountKey: ACCOUNT_KEY, selection: WINDOW, bars: SAVED_BARS };
  const rig = mountPicture({ preloaded });

  await rig.show(true);

  expect(host.calls).toEqual([]);
  expectPaintedSavedBars(rig);
});
