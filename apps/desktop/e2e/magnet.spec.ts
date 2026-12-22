import { expect, test } from '@playwright/test';
import type { IChartApi, ISeriesApi, SeriesType } from 'lightweight-charts';
import {
  DEFAULT_BAR_STYLE_APPEARANCE,
  type AreaAppearance,
  type BarStyleAppearance,
  type BarsAppearance,
  type BaselineAppearance,
  type ColumnsAppearance,
  type HighLowAppearance,
  type LineStyleAppearance,
} from '../src/features/chart/engine/barStyle/barStyleAppearance';
import { BarSeriesController } from '../src/features/chart/engine/bars/barSeriesController';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { ChartDrawingPoint } from '../src/features/chart/engine/drawings/drawingRecord';
import { PRICE_PANE, type DrawingPaneId } from '../src/features/chart/engine/drawings/drawingPaneStore';
import type { IndicatorLegendValue } from '../src/features/chart/engine/indicators/indicatorLayerState';
import { visiblePlotValues } from '../src/features/chart/engine/indicators/indicatorMagnetValues';
import {
  DrawingMagnet,
  magnetSettingsInForce,
  type MagnetIndicatorSource,
  type MagnetKeyHold,
  type MagnetPriceSource,
} from '../src/features/chart/engine/tools/drawingMagnet';
import {
  MAGNET_REACH_PX,
  barMagnetPrices,
  magnetPrice,
  type MagnetMode,
  type MagnetSettings,
} from '../src/features/chart/engine/tools/magnet';
import type { ChartDrawTarget, ChartTool, ChartToolHostBase } from '../src/features/chart/engine/tools/toolContract';
import { ChartToolSet } from '../src/features/chart/engine/tools/toolSet';
import type { Candle } from '../src/shared/bridge/types';
import { MS_PER_SECOND } from '../src/shared/time/units';
import { screenPointOf, timePriceOf, type GeometricAnchor } from '../src/features/tools/geometry/anchorPoint';
import {
  anchorDragHandle,
  pointDrawingToolOf,
  type GeometricToolSpec,
} from '../src/features/tools/geometry/pointDrawingTool';
import {
  MAGNET_KEYS_RELEASED,
  attachMagnetKeyHold,
  magnetKeyHoldOf,
  type MagnetKeyFlags,
  type MagnetKeyTarget,
} from '../src/features/tools/magnet/magnetKeyHold';
import {
  DEFAULT_MAGNET_SETTINGS,
  MAGNET_SETTINGS_KEY,
  createMagnetStore,
  loadMagnetSettings,
} from '../src/features/tools/magnet/magnetSettings';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/** The bar every styles test offers the magnet. */
const BAR: RenderBar = { time: 1_700_000_000, open: 100, high: 120, low: 90, close: 110, volume: 5 };

/** The candle the bar controller tests supply as history: the prices of BAR in the bridge's own shape. */
const CANDLE: Candle = {
  timeMs: BAR.time * MS_PER_SECOND,
  open: String(BAR.open),
  high: String(BAR.high),
  low: String(BAR.low),
  close: String(BAR.close),
  tickVolume: BAR.volume,
  spread: 0,
  realVolume: 0,
};

/** The Heikin Ashi style, which plots prices of its own instead of the cached bar's. */
const HEIKIN_ASHI_APPEARANCE = {
  ...DEFAULT_BAR_STYLE_APPEARANCE,
  style: 'heikinAshi',
  realPrices: false,
} as unknown as BarStyleAppearance;

const LINE_ON_CLOSE: LineStyleAppearance = {
  style: 'line',
  priceSource: 'close',
  color: '#2962ff',
  lineWidth: 2,
};

const LINE_ON_HL2: LineStyleAppearance = {
  style: 'line',
  priceSource: 'hl2',
  color: '#089981',
  lineWidth: 1,
};

const LINE_WITH_MARKERS_ON_CLOSE: LineStyleAppearance = {
  style: 'lineWithMarkers',
  priceSource: 'close',
  color: '#f23645',
  lineWidth: 3,
};

const STEP_LINE_ON_CLOSE: LineStyleAppearance = {
  style: 'stepLine',
  priceSource: 'close',
  color: '#7e57c2',
  lineWidth: 4,
};

const AREA_ON_HIGH: AreaAppearance = {
  style: 'area',
  priceSource: 'high',
  lineColor: '#2962ff',
  lineWidth: 2,
  fillTop: 'rgba(41, 98, 255, 0.28)',
  fillBottom: 'rgba(41, 98, 255, 0)',
};

const BASELINE_ON_OHLC4: BaselineAppearance = {
  style: 'baseline',
  priceSource: 'ohlc4',
  baseLevel: 50,
  topLine: '#089981',
  topFill: 'rgba(8, 153, 129, 0.28)',
  bottomLine: '#f23645',
  bottomFill: 'rgba(242, 54, 69, 0.28)',
  lineWidth: 2,
};

const COLUMNS: ColumnsAppearance = {
  style: 'columns',
  colorByPreviousClose: true,
  colors: { up: '#089981', down: '#f23645' },
};

const BARS_WITH_HLC: BarsAppearance = {
  style: 'bars',
  colorByPreviousClose: false,
  colors: { up: '#089981', down: '#f23645' },
  thinBars: false,
  hlcBars: true,
};

const BARS_WITHOUT_HLC: BarsAppearance = {
  style: 'bars',
  colorByPreviousClose: true,
  colors: { up: '#26a69a', down: '#ef5350' },
  thinBars: true,
  hlcBars: false,
};

const HIGH_LOW: HighLowAppearance = {
  style: 'highLow',
  body: { visible: true, color: '#2962ff' },
  borders: { visible: true, color: '#2962ff' },
  labels: { visible: true, color: '#f23645' },
};

/** The price the pointer is at in the y tests. */
const POINTER_PRICE = 100;

/** A pane scale where one price is one pixel: a price's y is 400 minus the price. */
function paneY(price: number): number {
  return 400 - price;
}

/** A pane scale whose price 999 lies off the scale, so the pane cannot place it. */
function paneYOffScaleAt999(price: number): number {
  return price === 999 ? Number.NaN : paneY(price);
}

/** A memory storage for one test; `seed` is written under the magnet key before the first read. */
function memoryStorage(seed?: unknown): Pick<Storage, 'getItem' | 'setItem'> {
  const entries = new Map<string, string>();
  if (seed !== undefined) {
    entries.set(MAGNET_SETTINGS_KEY, JSON.stringify(seed));
  }
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
  };
}

test('a weak magnet reaches 50 pixels and no further', () => {
  expect(MAGNET_REACH_PX).toBe(50);
});

test('a weak magnet snaps to a candidate 49 pixels away', () => {
  const snapped = magnetPrice({ price: POINTER_PRICE, candidates: [149], mode: 'weak', priceToY: paneY });
  expect(snapped).toBe(149);
});

test('a weak magnet leaves a candidate exactly 50 pixels away alone', () => {
  const kept = magnetPrice({ price: POINTER_PRICE, candidates: [150], mode: 'weak', priceToY: paneY });
  expect(kept).toBe(POINTER_PRICE);
});

test('a strong magnet snaps to a candidate far across the pane', () => {
  const snapped = magnetPrice({ price: POINTER_PRICE, candidates: [1000], mode: 'strong', priceToY: paneY });
  expect(snapped).toBe(1000);
});

test('the nearest of four candidates wins', () => {
  const candidates = [90, 105, 140, 300];
  const snapped = magnetPrice({ price: POINTER_PRICE, candidates, mode: 'strong', priceToY: paneY });
  expect(snapped).toBe(105);
});

test('a tie snaps to the earlier candidate', () => {
  const snapped = magnetPrice({ price: POINTER_PRICE, candidates: [90, 110], mode: 'strong', priceToY: paneY });
  expect(snapped).toBe(90);
});

test('a bar with no candidates leaves the price unchanged', () => {
  const kept = magnetPrice({ price: POINTER_PRICE, candidates: [], mode: 'strong', priceToY: paneY });
  expect(kept).toBe(POINTER_PRICE);
});

test('a candidate the pane cannot place is no candidate', () => {
  const candidates = [999, 130];
  const snapped = magnetPrice({ price: POINTER_PRICE, candidates, mode: 'strong', priceToY: paneYOffScaleAt999 });
  expect(snapped).toBe(130);
});

test('a price the pane cannot place is left unchanged', () => {
  const kept = magnetPrice({ price: 999, candidates: [130], mode: 'strong', priceToY: paneYOffScaleAt999 });
  expect(kept).toBe(999);
});

test('a line on the close offers the close', () => {
  expect(barMagnetPrices(BAR, LINE_ON_CLOSE)).toEqual([110]);
});

test('a line on the hl2 offers the midpoint of the range', () => {
  expect(barMagnetPrices(BAR, LINE_ON_HL2)).toEqual([105]);
});

test('a line with markers on the close offers the close', () => {
  expect(barMagnetPrices(BAR, LINE_WITH_MARKERS_ON_CLOSE)).toEqual([110]);
});

test('a step line on the close offers the close', () => {
  expect(barMagnetPrices(BAR, STEP_LINE_ON_CLOSE)).toEqual([110]);
});

test('an area on the high offers the high', () => {
  expect(barMagnetPrices(BAR, AREA_ON_HIGH)).toEqual([120]);
});

test('a baseline on the ohlc4 offers the average of the four prices', () => {
  expect(barMagnetPrices(BAR, BASELINE_ON_OHLC4)).toEqual([105]);
});

test('columns offer the close they stand on', () => {
  expect(barMagnetPrices(BAR, COLUMNS)).toEqual([110]);
});

test('bars that draw no open offer the high, the low and the close', () => {
  expect(barMagnetPrices(BAR, BARS_WITH_HLC)).toEqual([120, 90, 110]);
});

test('bars that draw an open offer the whole bar, the open first', () => {
  expect(barMagnetPrices(BAR, BARS_WITHOUT_HLC)).toEqual([100, 120, 90, 110]);
});

test('a high-low bar offers its high and its low', () => {
  expect(barMagnetPrices(BAR, HIGH_LOW)).toEqual([120, 90]);
});

test('candles offer the whole bar, the open first', () => {
  expect(barMagnetPrices(BAR, DEFAULT_BAR_STYLE_APPEARANCE)).toEqual([100, 120, 90, 110]);
});

test('the magnet starts off, weak and without the indicators', () => {
  expect(DEFAULT_MAGNET_SETTINGS).toEqual({ enabled: false, mode: 'weak', snapToIndicators: false });
  expect(loadMagnetSettings(memoryStorage())).toEqual(DEFAULT_MAGNET_SETTINGS);
});

test('each malformed field falls back to its own default', () => {
  const withMalformedSwitch = memoryStorage({ enabled: 'yes', mode: 'strong', snapToIndicators: true });
  expect(loadMagnetSettings(withMalformedSwitch)).toEqual({
    enabled: false,
    mode: 'strong',
    snapToIndicators: true,
  });

  const withMalformedMode = memoryStorage({ enabled: true, mode: 'medium', snapToIndicators: false });
  expect(loadMagnetSettings(withMalformedMode)).toEqual({ enabled: true, mode: 'weak', snapToIndicators: false });
});

test('settings that cannot be read back read as the defaults', () => {
  const unreadable = memoryStorage();
  unreadable.setItem(MAGNET_SETTINGS_KEY, '{');
  expect(loadMagnetSettings(unreadable)).toEqual(DEFAULT_MAGNET_SETTINGS);
});

test('choosing a mode turns the magnet on and saves both', () => {
  const storage = memoryStorage();
  const store = createMagnetStore(storage);
  store.getState().chooseMode('strong');
  expect(store.getState()).toMatchObject({ enabled: true, mode: 'strong' });
  expect(loadMagnetSettings(storage)).toEqual({ enabled: true, mode: 'strong', snapToIndicators: false });
});

test('a store can switch the magnet off again', () => {
  const storage = memoryStorage();
  const store = createMagnetStore(storage);
  store.getState().setEnabled(true);
  store.getState().setEnabled(false);
  expect(store.getState().enabled).toBe(false);
  expect(loadMagnetSettings(storage).enabled).toBe(false);
});

test('a reload reads back the settings that were saved', () => {
  const storage = memoryStorage();
  const store = createMagnetStore(storage);
  store.getState().setEnabled(true);
  store.getState().setSnapToIndicators(true);
  store.getState().chooseMode('strong');

  const reopened = createMagnetStore(storage);
  const saved = { enabled: true, mode: 'strong', snapToIndicators: true };
  expect(reopened.getState()).toMatchObject(saved);
  expect(loadMagnetSettings(storage)).toEqual(saved);
});

/** The own pane of an indicator, named by its instance id: it offers that indicator's plot values alone. */
const INDICATOR_PANE: DrawingPaneId = 'indicator';

/** A bar price source whose bar at `slot` offers `prices`; every other slot, and no `prices`, holds no bar. */
function barPricesAt(slot: number, prices: readonly number[] | undefined): MagnetPriceSource {
  return { magnetPrices: (candidateSlot) => (candidateSlot === slot ? prices : undefined) };
}

/** An indicator source whose panes offer no plot value, as a hidden indicator or a plot switched off does. */
const NO_PLOT_VALUES: MagnetIndicatorSource = { visiblePlotValuesAt: () => [] };

/** The magnet settings switched on at `mode`, with indicator snapping left off. */
function magnetOn(mode: MagnetMode): MagnetSettings {
  return { enabled: true, mode, snapToIndicators: false };
}

/** The magnet settings switched on at `mode`, with indicator snapping saved on. */
function magnetOnWithIndicators(mode: MagnetMode): MagnetSettings {
  return { enabled: true, mode, snapToIndicators: true };
}

/** The pane point of a snapped query: the price the pointer is at and where it lies on that pane scale. */
function snapAt(magnet: DrawingMagnet, slot: number | null, price: number, paneId: DrawingPaneId): number {
  return magnet.snap({ slot, price, paneId, priceToY: paneY });
}

/** A magnet over `barPrices` and, unless a test gives one, an indicator source offering no plot value. */
function magnetOver(
  barPrices: MagnetPriceSource,
  indicatorPrices: MagnetIndicatorSource = NO_PLOT_VALUES,
): DrawingMagnet {
  return new DrawingMagnet(barPrices, indicatorPrices);
}

test('a magnet that is off leaves the price as the pointer has it', () => {
  const magnet = magnetOver(barPricesAt(0, [149]));
  magnet.configure(DEFAULT_MAGNET_SETTINGS);
  expect(snapAt(magnet, 0, POINTER_PRICE, PRICE_PANE)).toBe(POINTER_PRICE);
});

test('a weak magnet on the price pane snaps to a bar price within reach', () => {
  const magnet = magnetOver(barPricesAt(0, [149]));
  magnet.configure(magnetOn('weak'));
  expect(snapAt(magnet, 0, POINTER_PRICE, PRICE_PANE)).toBe(149);
});

test('a strong magnet on the price pane snaps to a bar price far across the pane', () => {
  const magnet = magnetOver(barPricesAt(0, [1000]));
  magnet.configure(magnetOn('strong'));
  expect(snapAt(magnet, 0, POINTER_PRICE, PRICE_PANE)).toBe(1000);
});

test('a magnet on an indicator pane leaves the price as the pointer has it', () => {
  const magnet = magnetOver(barPricesAt(0, [1000]));
  magnet.configure(magnetOn('strong'));
  expect(snapAt(magnet, 0, POINTER_PRICE, INDICATOR_PANE)).toBe(POINTER_PRICE);
});

test('a magnet with no bar under the pointer leaves the price as the pointer has it', () => {
  const magnet = magnetOver(barPricesAt(0, [1000]));
  magnet.configure(magnetOn('strong'));
  expect(snapAt(magnet, null, POINTER_PRICE, PRICE_PANE)).toBe(POINTER_PRICE);
  expect(snapAt(magnet, 2, POINTER_PRICE, PRICE_PANE)).toBe(POINTER_PRICE);
});

/** One pane's offer of plot values at one bar slot: the values its visible plots hold there. */
interface PlotOffer {
  readonly paneId: DrawingPaneId;
  readonly slot: number;
  readonly prices: readonly number[];
}

/** An indicator source that answers each of `offers`, and offers nothing on any other pane or slot. */
function indicatorPricesOffering(offers: readonly PlotOffer[]): MagnetIndicatorSource {
  return {
    visiblePlotValuesAt: (paneId, slot) =>
      offers.filter((offer) => offer.paneId === paneId && offer.slot === slot).flatMap((offer) => offer.prices),
  };
}

/** One magnet query over both price sources: what the bars and the indicators of one pane offer at slot 0. */
interface SnapSourcesCase {
  readonly name: string;
  readonly settings: MagnetSettings;
  readonly paneId: DrawingPaneId;
  readonly barPrices: readonly number[] | undefined;
  readonly offers: readonly PlotOffer[];
  readonly snapped: number;
}

/**
 * What the sources offer at the bar slot 0 under the pointer price 100, where one price is one pixel: with the
 * indicators off only the bar's prices count, and only on the price pane; with them on the visible plots of the
 * pane join the bars there, and the nearest price wins whichever side offers it.
 */
const SNAP_SOURCES_CASES: readonly SnapSourcesCase[] = [
  {
    name: 'with the indicators off a bar price wins over a nearer indicator value',
    settings: magnetOn('strong'),
    paneId: PRICE_PANE,
    barPrices: [140],
    offers: [{ paneId: PRICE_PANE, slot: 0, prices: [110] }],
    snapped: 140,
  },
  {
    name: 'with the indicators off an own pane offers the magnet no candidate at all',
    settings: magnetOn('strong'),
    paneId: INDICATOR_PANE,
    barPrices: undefined,
    offers: [{ paneId: INDICATOR_PANE, slot: 0, prices: [110] }],
    snapped: POINTER_PRICE,
  },
  {
    name: 'with the indicators on the nearer bar price wins over an indicator value across the pane',
    settings: magnetOnWithIndicators('strong'),
    paneId: PRICE_PANE,
    barPrices: [140],
    offers: [{ paneId: PRICE_PANE, slot: 0, prices: [160] }],
    snapped: 140,
  },
  {
    name: 'with the indicators on the nearer indicator value wins over the bar price',
    settings: magnetOnWithIndicators('strong'),
    paneId: PRICE_PANE,
    barPrices: [140],
    offers: [{ paneId: PRICE_PANE, slot: 0, prices: [130] }],
    snapped: 130,
  },
  {
    name: 'an own pane snaps to its own plot, not to a nearer price of the bars or the price pane',
    settings: magnetOnWithIndicators('strong'),
    paneId: INDICATOR_PANE,
    barPrices: [140],
    offers: [
      { paneId: PRICE_PANE, slot: 0, prices: [110] },
      { paneId: INDICATOR_PANE, slot: 0, prices: [180] },
    ],
    snapped: 180,
  },
  {
    name: 'a weak magnet snaps to an indicator value within its reach',
    settings: magnetOnWithIndicators('weak'),
    paneId: PRICE_PANE,
    barPrices: undefined,
    offers: [{ paneId: PRICE_PANE, slot: 0, prices: [149] }],
    snapped: 149,
  },
  {
    name: 'a weak magnet leaves an indicator value at its reach alone',
    settings: magnetOnWithIndicators('weak'),
    paneId: PRICE_PANE,
    barPrices: undefined,
    offers: [{ paneId: PRICE_PANE, slot: 0, prices: [150] }],
    snapped: POINTER_PRICE,
  },
  {
    name: 'a hidden indicator, a plot switched off or a slot without a value offers the magnet nothing',
    settings: magnetOnWithIndicators('strong'),
    paneId: PRICE_PANE,
    barPrices: undefined,
    offers: [],
    snapped: POINTER_PRICE,
  },
];

for (const sourceCase of SNAP_SOURCES_CASES) {
  test(sourceCase.name, () => {
    const magnet = magnetOver(barPricesAt(0, sourceCase.barPrices), indicatorPricesOffering(sourceCase.offers));
    magnet.configure(sourceCase.settings);
    expect(snapAt(magnet, 0, POINTER_PRICE, sourceCase.paneId)).toBe(sourceCase.snapped);
  });
}

/** The colour these plots draw in, which the magnet never reads. */
const PLOT_COLOR = '#2962ff';

/** One indicator's plots at a bar: which of them are switched on there, and the legend value each holds. */
interface PlotValuesCase {
  readonly name: string;
  readonly plotVisible: readonly boolean[];
  readonly legendValues: readonly IndicatorLegendValue[];
  readonly offered: readonly number[];
}

/** What the plots of one indicator offer the magnet: a plot switched off and a plot without a value offer none. */
const PLOT_VALUES_CASES: readonly PlotValuesCase[] = [
  {
    name: 'a plot switched off offers the magnet no value, even where the bar holds one',
    plotVisible: [false, true],
    legendValues: [
      { value: 110, color: PLOT_COLOR },
      { value: 120, color: PLOT_COLOR },
    ],
    offered: [120],
  },
  {
    name: 'a plot without a value at the bar offers the magnet none',
    plotVisible: [true, true],
    legendValues: [
      { value: null, color: PLOT_COLOR },
      { value: 120, color: PLOT_COLOR },
    ],
    offered: [120],
  },
];

for (const valueCase of PLOT_VALUES_CASES) {
  test(valueCase.name, () => {
    expect(visiblePlotValues(valueCase.plotVisible, valueCase.legendValues)).toEqual(valueCase.offered);
  });
}

/** The modifier flags every pointer and keyboard event carries while each key combination is held. */
const NO_KEYS: MagnetKeyFlags = MAGNET_KEYS_RELEASED;
const CTRL_HELD: MagnetKeyFlags = { ctrlKey: true, metaKey: false, shiftKey: false };
const CMD_HELD: MagnetKeyFlags = { ctrlKey: false, metaKey: true, shiftKey: false };
const SHIFT_HELD: MagnetKeyFlags = { ctrlKey: false, metaKey: false, shiftKey: true };
const CTRL_SHIFT_HELD: MagnetKeyFlags = { ctrlKey: true, metaKey: false, shiftKey: true };
const CMD_SHIFT_HELD: MagnetKeyFlags = { ctrlKey: false, metaKey: true, shiftKey: true };

/** The three magnets a held key steers: off, on weak and on strong, each with indicator snapping saved on. */
const SAVED_MAGNET_OFF: MagnetSettings = { enabled: false, mode: 'weak', snapToIndicators: true };
const SAVED_WEAK_MAGNET: MagnetSettings = { enabled: true, mode: 'weak', snapToIndicators: true };
const SAVED_STRONG_MAGNET: MagnetSettings = { enabled: true, mode: 'strong', snapToIndicators: true };

/** What one saved magnet does while one combination of modifier keys is held. */
interface HeldKeyCase {
  readonly saved: MagnetSettings;
  readonly keys: MagnetKeyFlags;
  readonly enabled: boolean;
  readonly mode: MagnetMode;
}

/** Every saved magnet against every held key: Ctrl and Cmd invert, Shift switches off and wins over Ctrl. */
const HELD_KEY_CASES: readonly HeldKeyCase[] = [
  { saved: SAVED_MAGNET_OFF, keys: NO_KEYS, enabled: false, mode: 'weak' },
  { saved: SAVED_MAGNET_OFF, keys: CTRL_HELD, enabled: true, mode: 'strong' },
  { saved: SAVED_MAGNET_OFF, keys: CMD_HELD, enabled: true, mode: 'strong' },
  { saved: SAVED_MAGNET_OFF, keys: SHIFT_HELD, enabled: false, mode: 'weak' },
  { saved: SAVED_MAGNET_OFF, keys: CTRL_SHIFT_HELD, enabled: false, mode: 'weak' },
  { saved: SAVED_WEAK_MAGNET, keys: NO_KEYS, enabled: true, mode: 'weak' },
  { saved: SAVED_WEAK_MAGNET, keys: CTRL_HELD, enabled: false, mode: 'weak' },
  { saved: SAVED_WEAK_MAGNET, keys: CMD_HELD, enabled: false, mode: 'weak' },
  { saved: SAVED_WEAK_MAGNET, keys: SHIFT_HELD, enabled: false, mode: 'weak' },
  { saved: SAVED_WEAK_MAGNET, keys: CTRL_SHIFT_HELD, enabled: false, mode: 'weak' },
  { saved: SAVED_STRONG_MAGNET, keys: NO_KEYS, enabled: true, mode: 'strong' },
  { saved: SAVED_STRONG_MAGNET, keys: CTRL_HELD, enabled: false, mode: 'strong' },
  { saved: SAVED_STRONG_MAGNET, keys: CMD_HELD, enabled: false, mode: 'strong' },
  { saved: SAVED_STRONG_MAGNET, keys: SHIFT_HELD, enabled: false, mode: 'strong' },
  { saved: SAVED_STRONG_MAGNET, keys: CTRL_SHIFT_HELD, enabled: false, mode: 'strong' },
];

test('no held key, Ctrl, Cmd and Shift each name their held-key state', () => {
  expect(magnetKeyHoldOf(NO_KEYS)).toBe('none');
  expect(magnetKeyHoldOf(CTRL_HELD)).toBe('invert');
  expect(magnetKeyHoldOf(CMD_HELD)).toBe('invert');
  expect(magnetKeyHoldOf(SHIFT_HELD)).toBe('off');
});

test('a held Shift wins over a held Ctrl or Cmd', () => {
  expect(magnetKeyHoldOf(CTRL_SHIFT_HELD)).toBe('off');
  expect(magnetKeyHoldOf(CMD_SHIFT_HELD)).toBe('off');
});

test('every saved magnet follows every held key without changing the saved settings', () => {
  for (const heldCase of HELD_KEY_CASES) {
    const inForce = magnetSettingsInForce(heldCase.saved, magnetKeyHoldOf(heldCase.keys));
    expect(inForce).toEqual({
      enabled: heldCase.enabled,
      mode: heldCase.mode,
      snapToIndicators: heldCase.saved.snapToIndicators,
    });
  }
});

test('an inverted magnet keeps the saved indicator choice, whichever way it was saved', () => {
  const withoutIndicators: MagnetSettings = { enabled: false, mode: 'weak', snapToIndicators: false };
  expect(magnetSettingsInForce(withoutIndicators, 'invert')).toEqual({
    enabled: true,
    mode: 'strong',
    snapToIndicators: false,
  });
  expect(magnetSettingsInForce(SAVED_MAGNET_OFF, 'invert').snapToIndicators).toBe(true);
});

test('an off magnet configured from the store snaps as a strong one while Ctrl is held', () => {
  const storage = memoryStorage();
  const store = createMagnetStore(storage);
  const magnet = magnetOver(barPricesAt(0, [1000]));
  magnet.configure(store.getState());
  magnet.setKeyHold(magnetKeyHoldOf(CTRL_HELD));
  expect(snapAt(magnet, 0, POINTER_PRICE, PRICE_PANE)).toBe(1000);
  magnet.setKeyHold(magnetKeyHoldOf(NO_KEYS));
  expect(snapAt(magnet, 0, POINTER_PRICE, PRICE_PANE)).toBe(POINTER_PRICE);
  expect(loadMagnetSettings(storage)).toEqual(DEFAULT_MAGNET_SETTINGS);
  expect(store.getState()).toMatchObject({ ...DEFAULT_MAGNET_SETTINGS });
});

test('a weak magnet stops snapping while Cmd is held and snaps again once it is released', () => {
  const magnet = magnetOver(barPricesAt(0, [149]));
  magnet.configure(magnetOn('weak'));
  magnet.setKeyHold(magnetKeyHoldOf(CMD_HELD));
  expect(snapAt(magnet, 0, POINTER_PRICE, PRICE_PANE)).toBe(POINTER_PRICE);
  magnet.setKeyHold(magnetKeyHoldOf(NO_KEYS));
  expect(snapAt(magnet, 0, POINTER_PRICE, PRICE_PANE)).toBe(149);
});

test('a strong magnet stops snapping while Shift is held, and stays off when Ctrl is held with it', () => {
  const magnet = magnetOver(barPricesAt(0, [1000]));
  magnet.configure(magnetOn('strong'));
  magnet.setKeyHold(magnetKeyHoldOf(SHIFT_HELD));
  expect(snapAt(magnet, 0, POINTER_PRICE, PRICE_PANE)).toBe(POINTER_PRICE);
  magnet.setKeyHold(magnetKeyHoldOf(CTRL_SHIFT_HELD));
  expect(snapAt(magnet, 0, POINTER_PRICE, PRICE_PANE)).toBe(POINTER_PRICE);
  magnet.setKeyHold(magnetKeyHoldOf(NO_KEYS));
  expect(snapAt(magnet, 0, POINTER_PRICE, PRICE_PANE)).toBe(1000);
});

/** A listener the held-key wiring attached to the window stand-in. */
interface AttachedListener {
  readonly type: string;
  readonly listener: (keys: MagnetKeyFlags) => void;
  readonly capture: boolean;
}

/** A window stand-in that keeps the listeners the held-key wiring attaches, so a test can dispatch to them. */
function fakeKeyWindow(): {
  target: MagnetKeyTarget;
  dispatch: (type: string, keys: MagnetKeyFlags) => void;
  attached: () => { type: string; capture: boolean }[];
} {
  const listeners: AttachedListener[] = [];
  const target = {
    addEventListener: (type: string, listener: (keys: MagnetKeyFlags) => void, capture = false) => {
      listeners.push({ type, listener, capture });
    },
    removeEventListener: (type: string, listener: (keys: MagnetKeyFlags) => void) => {
      const index = listeners.findIndex((entry) => entry.type === type && entry.listener === listener);
      if (index >= 0) {
        listeners.splice(index, 1);
      }
    },
  } as unknown as MagnetKeyTarget;
  return {
    target,
    dispatch: (type, keys) => {
      for (const entry of listeners.filter((listening) => listening.type === type)) {
        entry.listener(keys);
      }
    },
    attached: () => listeners.map(({ type, capture }) => ({ type, capture })),
  };
}

test('the held keys are read on the window in the capture phase, with a blur beside them', () => {
  const windowStandIn = fakeKeyWindow();
  attachMagnetKeyHold(windowStandIn.target, () => undefined);
  expect(windowStandIn.attached()).toEqual([
    { type: 'pointerdown', capture: true },
    { type: 'pointermove', capture: true },
    { type: 'keydown', capture: true },
    { type: 'keyup', capture: true },
    { type: 'blur', capture: false },
  ]);
});

test('the held keys hand the magnet a state only when it changes', () => {
  const holds: MagnetKeyHold[] = [];
  const windowStandIn = fakeKeyWindow();
  attachMagnetKeyHold(windowStandIn.target, (hold) => holds.push(hold));
  windowStandIn.dispatch('keydown', NO_KEYS);
  windowStandIn.dispatch('keydown', CTRL_HELD);
  windowStandIn.dispatch('pointermove', CTRL_HELD);
  windowStandIn.dispatch('keyup', NO_KEYS);
  windowStandIn.dispatch('pointerdown', NO_KEYS);
  expect(holds).toEqual(['invert', 'none']);
});

test('a window blur releases the keys held across a move', () => {
  const holds: MagnetKeyHold[] = [];
  const windowStandIn = fakeKeyWindow();
  attachMagnetKeyHold(windowStandIn.target, (hold) => holds.push(hold));
  windowStandIn.dispatch('pointerdown', SHIFT_HELD);
  windowStandIn.dispatch('blur', NO_KEYS);
  expect(holds).toEqual(['off', 'none']);
});

test('detaching the held-key wiring drops every listener it attached', () => {
  const holds: MagnetKeyHold[] = [];
  const windowStandIn = fakeKeyWindow();
  const detach = attachMagnetKeyHold(windowStandIn.target, (hold) => holds.push(hold));
  detach();
  windowStandIn.dispatch('keydown', CTRL_HELD);
  expect(windowStandIn.attached()).toEqual([]);
  expect(holds).toEqual([]);
});

/**
 * A chart library object whose every unlisted member answers a callable stand-in, so the bar controller
 * can apply a style in Node; the members the controller reads are the ones listed.
 */
function inert<T>(members: Record<string, unknown>): T {
  const proxy: unknown = new Proxy(members, {
    get: (target, property) => (property in target ? (Reflect.get(target, property) as unknown) : () => proxy),
  });
  return proxy as T;
}

/** A chart whose series are inert stand-ins: enough for the bar controller to draw a style in Node. */
function inertChart(): IChartApi {
  return inert<IChartApi>({
    addSeries: () => inert<ISeriesApi<SeriesType>>({}),
    removeSeries: () => undefined,
  });
}

/** A candle series the controller can write to, ordered under the bar style series. */
function inertCandles(): ISeriesApi<'Candlestick'> {
  return inert<ISeriesApi<'Candlestick'>>({ seriesOrder: () => 0 });
}

test('hidden bars offer the magnet no prices', () => {
  const controller = new BarSeriesController(inertCandles(), inertChart());
  expect(controller.replace([CANDLE], 'M1')).toBe(true);
  controller.setBarsHidden(true);
  expect(controller.magnetPrices(0)).toBeUndefined();
});

test('a Heikin Ashi bar offers the prices its style draws, not the cached ones', () => {
  const controller = new BarSeriesController(inertCandles(), inertChart());
  expect(controller.replace([CANDLE], 'M1')).toBe(true);
  controller.setBarStyle(HEIKIN_ASHI_APPEARANCE);
  const prices = controller.magnetPrices(0) ?? [];
  // The first Heikin Ashi close averages the cached open, high, low and close, so the cached close is no price.
  expect(prices).toContain(105);
  expect(prices).not.toContain(110);
});

/** Pane x of a bar slot in the preview host geometry: four bars twenty pixels apart. */
const PREVIEW_SLOT_WIDTH_PX = 20;

function slotX(slot: number): number {
  return slot * PREVIEW_SLOT_WIDTH_PX;
}

/** The prices the fake bar price source offers for each slot in the two-point tool tests. */
const TOOL_SLOT_PRICES = new Map<number, readonly number[]>([
  [1, [110]],
  [2, [150]],
  [3, [300]],
]);

/** The drawing rules of the two-point test tool: two time-and-price anchors on bar slots, and no settings. */
const TWO_POINT_RULES: GeometricToolSpec['rules'] = {
  inputs: [],
  styles: [],
  points: { min: 2, max: 2, anchor: 'timePrice', timeCoordinate: 'bar' },
};

interface PanePoint {
  readonly x: number;
  readonly y: number;
}

/** The anchors of one preview the two-point tool painted. */
type PreviewAnchors = readonly GeometricAnchor[];

interface TwoPointHarness {
  readonly set: ChartToolSet;
  readonly previews: PreviewAnchors[];
  readonly magnet: DrawingMagnet;
}

/** A two-point tool over the preview geometry that records the anchor of every preview it paints. */
function twoPointSpec(previews: PreviewAnchors[]): GeometricToolSpec {
  return {
    toolId: 'twoPoint',
    pointCount: 2,
    anchorKind: 'timePrice',
    rules: TWO_POINT_RULES,
    paint: (_target, context) => {
      if (context.isPreview) {
        previews.push(context.anchors);
      }
    },
    hitTest: () => true,
    handlesFor: (context) =>
      context.anchors.flatMap((anchor, index) => {
        const point = screenPointOf(context.host.geometry, anchor, 'timePrice');
        return point === null ? [] : [anchorDragHandle(`anchor-${index}`, index, point)];
      }),
  };
}

/** The preview chart's default tool, which a placement returns to as the app's chart does. */
const PASSIVE_TOOL_ID = 'passive';

/** A default tool that consumes no pointer event, so every gesture routes through the two-point tool. */
class PassiveTool implements ChartTool {}

/** A chart tool set whose host magnet snaps prices to the preview host's bar slots, configured `settings`. */
function twoPointChart(settings: MagnetSettings = magnetOn('strong')): TwoPointHarness {
  const previews: PreviewAnchors[] = [];
  const magnet = magnetOver({ magnetPrices: (slot) => TOOL_SLOT_PRICES.get(slot) });
  magnet.configure(settings);
  const host = { ...createPreviewToolHost(), magnet } as unknown as ChartToolHostBase;
  const set = new ChartToolSet(
    [
      { id: PASSIVE_TOOL_ID, placesDrawings: false, toolClass: PassiveTool },
      { id: 'twoPoint', placesDrawings: true, toolClass: pointDrawingToolOf(twoPointSpec(previews)) },
    ],
    PASSIVE_TOOL_ID,
    host,
    { cursorChanged: () => undefined, selectionChanged: () => undefined, drawingsChanged: () => undefined },
  );
  set.activateDefaultTool();
  set.selectTool('twoPoint');
  return { set, previews, magnet };
}

/** Presses and releases at each pane point, placing both anchors, then returns to the default tool. */
function placeTwoPoints(set: ChartToolSet, first: PanePoint, second: PanePoint): void {
  [first, second].forEach((point) => {
    set.pointerDown(point.x, point.y);
    set.pointerUp('released');
  });
  // The preview host's returnToDefaultTool does nothing, so the test picks it here, as placing does in the app.
  set.selectTool(PASSIVE_TOOL_ID);
}

/** The stored points of the one drawing the two-point tool placed. */
function placedPoints(set: ChartToolSet): readonly ChartDrawingPoint[] {
  const records = set.exportDrawings();
  expect(records).toHaveLength(1);
  const record = records[0];
  if (record === undefined) {
    throw new Error('the two-point tool placed no drawing');
  }
  return record.points;
}

/** The stored prices as numbers, which a record holds as decimal text. */
function pricesOf(points: readonly ChartDrawingPoint[]): number[] {
  return points.map((point) => Number(point.price));
}

/** The pane layer target a rubber band preview paints into. */
const PREVIEW_TARGET = {
  context: { save: () => undefined, restore: () => undefined },
  layer: { surface: 'pane', depth: 'belowTradingOverlays' },
} as unknown as ChartDrawTarget;

test('a placed point snaps its price to the bar under the pointer and keeps the pointer time', () => {
  const { set } = twoPointChart();
  placeTwoPoints(set, { x: slotX(1), y: paneY(97) }, { x: slotX(2), y: paneY(130) });
  const points = placedPoints(set);
  expect(pricesOf(points)).toEqual([110, 150]);
  expect(points.map((point) => point.timeMs)).toEqual([1_080_000, 1_140_000]);
});

/** The preview the rubber band painted last; the tool paints one for every rubber-band move. */
function lastPreview(previews: PreviewAnchors[]): PreviewAnchors {
  const preview = previews[previews.length - 1];
  if (preview === undefined) {
    throw new Error('the two-point tool painted no preview');
  }
  return preview;
}

/** Places one anchor at slot 1 and rubber-bands the pointer to slot 2, answering the preview it painted. */
function rubberBandToSlotTwo(set: ChartToolSet, previews: PreviewAnchors[]): PreviewAnchors {
  set.pointerDown(slotX(1), paneY(97));
  set.pointerUp('released');
  set.pointerMove(slotX(2), paneY(130));
  set.draw(PREVIEW_TARGET);
  return lastPreview(previews);
}

/** Drags the handle of a first anchor placed at the price 110 to slot 3 over the pointer price 97. */
function dragFirstHandleToSlotThree(set: ChartToolSet): readonly ChartDrawingPoint[] {
  set.pointerDown(slotX(1), paneY(110));
  set.pointerMove(slotX(3), paneY(97));
  set.pointerUp('released');
  return placedPoints(set);
}

test('the rubber band snaps the pointer price to the bar under it without moving its time', () => {
  const { set, previews } = twoPointChart();
  const preview = rubberBandToSlotTwo(set, previews);
  expect(timePriceOf(preview[0])?.price).toBe(110);
  expect(timePriceOf(preview[1])?.price).toBe(150);
  expect(timePriceOf(preview[1])?.timeMs).toBe(1_140_000);
});

test('a handle drag snaps the dragged anchor price to the bar under the pointer', () => {
  const { set } = twoPointChart();
  placeTwoPoints(set, { x: slotX(1), y: paneY(97) }, { x: slotX(2), y: paneY(130) });
  const points = dragFirstHandleToSlotThree(set);
  expect(pricesOf(points)).toEqual([300, 150]);
  expect(points.map((point) => point.timeMs)).toEqual([1_200_000, 1_140_000]);
});

test('a body drag moves the drawing by the raw pointer without snapping', () => {
  const { set } = twoPointChart();
  placeTwoPoints(set, { x: slotX(1), y: paneY(97) }, { x: slotX(2), y: paneY(130) });
  set.pointerDown(slotX(1.5), paneY(130));
  set.pointerMove(slotX(1.5), paneY(140));
  set.pointerUp('released');
  const points = placedPoints(set);
  expect(pricesOf(points)).toEqual([120, 160]);
  expect(points.map((point) => point.timeMs)).toEqual([1_080_000, 1_140_000]);
});

/** One gesture under held keys: the saved magnet, the key combinations it sees in turn, and its end prices. */
interface HeldGestureCase {
  readonly name: string;
  readonly saved: MagnetSettings;
  readonly keys: readonly MagnetKeyFlags[];
  readonly prices: readonly number[];
}

/** Holds each key combination of `keys` in turn, so the magnet works with the last of them in force. */
function holdKeys(magnet: DrawingMagnet, keys: readonly MagnetKeyFlags[]): void {
  keys.forEach((held) => magnet.setKeyHold(magnetKeyHoldOf(held)));
}

/** The prices of the two anchors a rubber band paints, the placed one first. */
function rubberBandPrices(preview: PreviewAnchors): (number | undefined)[] {
  return [timePriceOf(preview[0])?.price, timePriceOf(preview[1])?.price];
}

/** What the held keys do to the rubber band over the bar slots 1 and 2: Ctrl inverts, Shift switches off. */
const RUBBER_BAND_KEY_CASES: readonly HeldGestureCase[] = [
  {
    name: 'a held Ctrl makes an off magnet snap the rubber band to the bar under the pointer',
    saved: DEFAULT_MAGNET_SETTINGS,
    keys: [CTRL_HELD],
    prices: [110, 150],
  },
  {
    name: 'a held Ctrl switches a strong magnet off for the rubber band',
    saved: magnetOn('strong'),
    keys: [CTRL_HELD],
    prices: [97, 130],
  },
  {
    name: 'a held Shift switches a strong magnet off for the rubber band',
    saved: magnetOn('strong'),
    keys: [SHIFT_HELD],
    prices: [97, 130],
  },
  {
    name: 'releasing Ctrl restores the saved off magnet for the next rubber-band move',
    saved: DEFAULT_MAGNET_SETTINGS,
    keys: [CTRL_HELD, NO_KEYS],
    prices: [97, 130],
  },
];

for (const gesture of RUBBER_BAND_KEY_CASES) {
  test(gesture.name, () => {
    const { set, previews, magnet } = twoPointChart(gesture.saved);
    holdKeys(magnet, gesture.keys);
    expect(rubberBandPrices(rubberBandToSlotTwo(set, previews))).toEqual(gesture.prices);
  });
}

/** One handle drag under held keys: the keys it sees while the anchors are placed, and while one is dragged. */
interface HeldDragCase {
  readonly name: string;
  readonly saved: MagnetSettings;
  readonly placementKeys: MagnetKeyFlags;
  readonly dragKeys: readonly MagnetKeyFlags[];
  readonly prices: readonly number[];
}

/** What the held keys do to a drag of the first anchor to bar slot 3, which ends at the pointer price 97. */
const HANDLE_DRAG_KEY_CASES: readonly HeldDragCase[] = [
  {
    name: 'a held Ctrl makes an off magnet snap a dragged handle to the bar under the pointer',
    saved: DEFAULT_MAGNET_SETTINGS,
    placementKeys: CTRL_HELD,
    dragKeys: [CTRL_HELD],
    prices: [300, 150],
  },
  {
    name: 'a held Ctrl switches a strong magnet off while the handle is dragged',
    saved: magnetOn('strong'),
    placementKeys: NO_KEYS,
    dragKeys: [CTRL_HELD],
    prices: [97, 150],
  },
  {
    name: 'releasing Ctrl restores the saved strong magnet for the next handle drag',
    saved: magnetOn('strong'),
    placementKeys: NO_KEYS,
    dragKeys: [CTRL_HELD, NO_KEYS],
    prices: [300, 150],
  },
];

for (const dragCase of HANDLE_DRAG_KEY_CASES) {
  test(dragCase.name, () => {
    const { set, magnet } = twoPointChart(dragCase.saved);
    magnet.setKeyHold(magnetKeyHoldOf(dragCase.placementKeys));
    placeTwoPoints(set, { x: slotX(1), y: paneY(97) }, { x: slotX(2), y: paneY(130) });
    holdKeys(magnet, dragCase.dragKeys);
    const points = dragFirstHandleToSlotThree(set);
    expect(pricesOf(points)).toEqual(dragCase.prices);
    expect(points.map((point) => point.timeMs)).toEqual([1_200_000, 1_140_000]);
  });
}
