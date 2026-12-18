import { expect, test } from '@playwright/test';
import type { SavedIndicator } from '../src/features/chart/chartSettings/savedIndicators';
import type { ChartLayerEntry } from '../src/features/chart/engine/drawings/chartDrawings';
import { DEFAULT_TIMEFRAME_VISIBILITY } from '../src/features/chart/engine/drawings/timeframeVisibility';
import {
  highestPricePaneZOrder,
  indicatorPaneRows,
  pricePaneRowEdits,
  pricePaneRows,
  visualOrderTargetIndex,
  type PricePaneRow,
} from '../src/features/object-tree/pricePaneRows';

/**
 * The rows of the price pane and what a move of one of them means: the tree prints the drawings, the price-pane
 * indicators and the price bars in one list, highest height first, so a row moved past another renumbers the heights
 * the chart paints them at — whatever the two rows hold, a drawing, an indicator or the bars. All of it is pure, so no
 * browser is involved.
 */

/** The tool every seeded drawing belongs to. */
const PROFILE_TOOL_ID = 'fixed-range-volume-profile';

/** The moving averages these cases list, with the heights the records of a chart that moved rows store. */
const SAVED_SMA_9: SavedIndicator = { instanceId: 'sma-1', definitionId: 'sma', settings: {} };
const SAVED_EMA_9: SavedIndicator = { instanceId: 'ema-1', definitionId: 'ema', settings: {} };
const SAVED_EMA_UNDER_BARS: SavedIndicator = { ...SAVED_EMA_9, belowBars: true };
const SAVED_SMA_AT_2: SavedIndicator = { ...SAVED_SMA_9, zOrder: 2 };
const SAVED_EMA_AT_1: SavedIndicator = { ...SAVED_EMA_9, zOrder: 1 };
const SAVED_EMA_AT_MINUS_1: SavedIndicator = { ...SAVED_EMA_UNDER_BARS, zOrder: -1 };

/** The bars marker of the chart's layer list. */
const BARS: ChartLayerEntry = { kind: 'bars' };

/** The drawing these cases move, which its row lists by its id. */
const MOVED_DRAWING_ID = 'profile';

/** The fields every seeded drawing record shares: a profile over one bar of the stub's window. */
function drawingRecord(id: string) {
  return {
    id,
    toolId: PROFILE_TOOL_ID,
    locked: false,
    visible: true,
    timeframeVisibility: DEFAULT_TIMEFRAME_VISIBILITY,
    settings: {},
    points: [{ timeMs: 1, price: null }],
  };
}

/** One drawing of the chart's layer list at the height the engine saved with it. */
function drawingAt(id: string, zOrder: number): ChartLayerEntry {
  return { kind: 'drawing', record: { ...drawingRecord(id), belowBars: zOrder < 0, zOrder } };
}

/** One drawing of an indicator's own pane at the height the engine saved with it. */
function drawingOnPane(id: string, zOrder: number, paneId: string): ChartLayerEntry {
  return { kind: 'drawing', record: { ...drawingRecord(id), belowBars: zOrder < 0, zOrder, paneId } };
}

/** A drawing as a record from before drawings had heights holds it: painted over the bars. */
function drawingOverBars(id: string): ChartLayerEntry {
  return { kind: 'drawing', record: { ...drawingRecord(id), belowBars: false } };
}

/** A drawing as a record from before drawings had heights holds it: painted under the bars. */
function drawingUnderBars(id: string): ChartLayerEntry {
  return { kind: 'drawing', record: { ...drawingRecord(id), belowBars: true } };
}

/** The rows as plain keys, topmost first: an indicator by its instance id, a drawing by its id, the bars as 'bars'. */
function rowKeys(rows: readonly PricePaneRow[]): string[] {
  return rows.map((row) => {
    if (row.kind !== 'layer') {
      return row.indicator.saved.instanceId;
    }
    return row.layer.kind === 'bars' ? 'bars' : row.layer.record.id;
  });
}

test('the rows sort the drawings and the indicators by height around the bars row', () => {
  const rows = pricePaneRows([drawingAt('top', 3), BARS, drawingAt('low', -2)], [SAVED_SMA_AT_2, SAVED_EMA_AT_MINUS_1]);

  expect(rowKeys(rows)).toEqual(['top', 'sma-1', 'bars', 'ema-1', 'low']);
});

test("an indicator's own pane lists its drawings around the indicator", () => {
  const layers = [
    drawingOnPane('top', 1024, 'rsi-1'),
    drawingAt('price', 5),
    BARS,
    drawingOnPane('low', -1024, 'rsi-1'),
  ];
  const saved = [{ instanceId: 'rsi-1', definitionId: 'rsi', settings: {} }];

  expect(rowKeys(indicatorPaneRows(layers, saved, 'rsi-1'))).toEqual(['top', 'rsi-1', 'low']);
  expect(rowKeys(pricePaneRows(layers, saved))).toEqual(['price', 'bars']);
});

test('the rows of a chart saved without heights keep the order the chart painted them in', () => {
  const rows = pricePaneRows(
    [drawingOverBars('top'), BARS, drawingUnderBars('bottom')],
    [SAVED_SMA_9, SAVED_EMA_UNDER_BARS],
  );

  expect(rowKeys(rows)).toEqual(['top', 'sma-1', 'bars', 'ema-1', 'bottom']);
});

test('moving a drawing row under an indicator row renumbers the height of both of them', () => {
  const rows = pricePaneRows([drawingAt(MOVED_DRAWING_ID, 2), BARS], [SAVED_EMA_AT_1]);
  expect(rowKeys(rows)).toEqual([MOVED_DRAWING_ID, 'ema-1', 'bars']);

  const edits = pricePaneRowEdits(rows, 0, 1);

  expect(edits).toEqual({
    drawings: [{ ref: { toolId: PROFILE_TOOL_ID, drawingId: MOVED_DRAWING_ID }, zOrder: 1 }],
    indicators: new Map([['ema-1', 2]]),
  });
});

test('moving an indicator row across the bars row puts it under them and keeps the heights that did not change', () => {
  const rows = pricePaneRows([BARS], [SAVED_SMA_AT_2, SAVED_EMA_AT_1]);
  expect(rowKeys(rows)).toEqual(['sma-1', 'ema-1', 'bars']);

  const edits = pricePaneRowEdits(rows, 0, 2);

  expect(edits).toEqual({
    indicators: new Map([['sma-1', -1]]),
  });
});

test('a row dropped on its own place changes nothing, and so does an index outside the list', () => {
  const rows = pricePaneRows([BARS], [SAVED_SMA_9]);

  expect(pricePaneRowEdits(rows, 1, 1)).toEqual({});
  expect(pricePaneRowEdits(rows, 0, 5)).toEqual({});
  expect(pricePaneRowEdits(rows, -1, 0)).toEqual({});
});

/** The rows the paint-order cases move: two drawings and two plots, on either side of the bars. */
function mixedRows(): readonly PricePaneRow[] {
  return pricePaneRows([drawingAt('top', 3), BARS, drawingAt('low', -2)], [SAVED_SMA_AT_2, SAVED_EMA_AT_MINUS_1]);
}

/** The indexes of those rows: 'top' 0, 'sma-1' 1, 'bars' 2, 'ema-1' 3, 'low' 4. */
const TOP_ROW_INDEX = 0;
const SMA_ROW_INDEX = 1;
const BARS_ROW_INDEX = 2;
const EMA_ROW_INDEX = 3;
const LOW_ROW_INDEX = 4;

test('a paint-order command moves a row within its own side of the bars', () => {
  const rows = mixedRows();
  expect(rowKeys(rows)).toEqual(['top', 'sma-1', 'bars', 'ema-1', 'low']);

  expect(visualOrderTargetIndex(rows, SMA_ROW_INDEX, 'front')).toBe(TOP_ROW_INDEX);
  expect(visualOrderTargetIndex(rows, SMA_ROW_INDEX, 'forward')).toBe(TOP_ROW_INDEX);
  expect(visualOrderTargetIndex(rows, TOP_ROW_INDEX, 'back')).toBe(SMA_ROW_INDEX);
  expect(visualOrderTargetIndex(rows, LOW_ROW_INDEX, 'forward')).toBe(EMA_ROW_INDEX);
  expect(visualOrderTargetIndex(rows, EMA_ROW_INDEX, 'backward')).toBe(LOW_ROW_INDEX);
});

test('a paint-order command that would leave the order as it is names no row', () => {
  const rows = mixedRows();

  // The bars are the next row under the SMA, and the low drawing ends its own side of them.
  expect(visualOrderTargetIndex(rows, SMA_ROW_INDEX, 'backward')).toBeUndefined();
  expect(visualOrderTargetIndex(rows, SMA_ROW_INDEX, 'back')).toBeUndefined();
  expect(visualOrderTargetIndex(rows, TOP_ROW_INDEX, 'front')).toBeUndefined();
  expect(visualOrderTargetIndex(rows, LOW_ROW_INDEX, 'backward')).toBeUndefined();
  expect(visualOrderTargetIndex(rows, LOW_ROW_INDEX, 'back')).toBeUndefined();
});

test('the bars row and an index outside the rows name no row', () => {
  const rows = mixedRows();

  expect(visualOrderTargetIndex(rows, BARS_ROW_INDEX, 'front')).toBeUndefined();
  expect(visualOrderTargetIndex(rows, BARS_ROW_INDEX, 'back')).toBeUndefined();
  expect(visualOrderTargetIndex(rows, -1, 'front')).toBeUndefined();
  expect(visualOrderTargetIndex(rows, rows.length, 'backward')).toBeUndefined();
});

test('the highest height of the pane is the height of its topmost row', () => {
  expect(highestPricePaneZOrder(mixedRows())).toBe(3);
  // The bars hold the pane at zero while no row paints over them.
  expect(highestPricePaneZOrder(pricePaneRows([BARS], []))).toBe(0);
});
