import {
  isStoredZOrder,
  legacyZOrders,
  mergePricePane,
  movedZOrders,
  renumberZOrders,
  type LegacyDrawingRef,
  type LegacyPricePaneOrder,
  type PricePaneItem,
  type PricePaneRef,
} from '../src/features/chart/engine/surface/pricePaneOrder';
import { expect, test } from '@playwright/test';

/**
 * The price pane's one z-order model: the whole height every row — a drawing, an indicator or the bars — paints at,
 * how the rows merge into one list, and where a moved row lands once the move renumbers the whole pane. The heights
 * follow the two orders the app keeps today (the chart's layer list and the indicators' saved order with their side of
 * the bars), so the model can take over from them without a row moving on screen.
 */

/** The tool every drawing of these cases is drawn by; a height never looks at the tool, only at the drawing. */
const TOOL_ID = 'trend-line';

/** The key the object tree prints for the bars row in place of an id. */
const BARS_ROW_KEY = 'bars';

/** One saved drawing of the fixtures below. */
function drawing(drawingId: string): LegacyDrawingRef {
  return { toolId: TOOL_ID, drawingId };
}

/** A drawing row at `zOrder`, so a case can state heights instead of re-typing a ref. */
function drawingAt(drawingId: string, zOrder: number): PricePaneItem {
  return { ref: { kind: 'drawing', toolId: TOOL_ID, drawingId }, zOrder };
}

/** An indicator row at `zOrder`. */
function indicatorAt(instanceId: string, zOrder: number): PricePaneItem {
  return { ref: { kind: 'indicator', instanceId }, zOrder };
}

/** The bars row, which every price pane holds and every other height is measured from. */
const BARS_ROW: PricePaneItem = { ref: { kind: 'bars' }, zOrder: 0 };

/** The key the object tree prints for one row: a drawing's id, an indicator's instance id, or 'bars'. */
function rowKey(ref: PricePaneRef): string {
  switch (ref.kind) {
    case 'drawing':
      return ref.drawingId;
    case 'indicator':
      return ref.instanceId;
    case 'bars':
      return BARS_ROW_KEY;
  }
}

/** The keys of `rows`, in the order they arrive. */
function keysOf(rows: readonly PricePaneItem[]): string[] {
  return rows.map((row) => rowKey(row.ref));
}

/** The rows' keys with their heights, for a case that pins the numbers. */
function heightsOf(rows: readonly PricePaneItem[]): Record<string, number> {
  return Object.fromEntries(rows.map((row): [string, number] => [rowKey(row.ref), row.zOrder]));
}

/** The rows a move answers; a move that answers nothing fails the case that expected one. */
function movedRowsOrFail(rows: readonly PricePaneItem[], fromIndex: number, toIndex: number): readonly PricePaneItem[] {
  const moved = movedZOrders(rows, fromIndex, toIndex);
  expect(moved).not.toBeUndefined();
  return moved ?? [];
}

/** A mixed price pane as the app orders it today: drawings and indicators on both sides of the bars. */
const MIXED_ORDER: LegacyPricePaneOrder = {
  // The layer list holds the drawings over the bars bottom first, so the last one given is the topmost.
  drawingsOverBars: [drawing('over-low'), drawing('over-high')],
  // The settings document holds the indicators top first, over the bars and under them alike.
  indicatorsOverBars: ['over-top', 'over-bottom'],
  indicatorsUnderBars: ['under-top', 'under-bottom'],
  drawingsUnderBars: [drawing('under-low'), drawing('under-high')],
};

test('legacy heights count away from the bars and split the room beside them', () => {
  expect(heightsOf(legacyZOrders(MIXED_ORDER))).toEqual({
    'over-low': 1024,
    'over-high': 2048,
    'over-top': 683,
    'over-bottom': 341,
    [BARS_ROW_KEY]: 0,
    'under-top': -341,
    'under-bottom': -683,
    'under-low': -2048,
    'under-high': -1024,
  });
});

test('legacy heights order the rows as the object tree lists them', () => {
  expect(keysOf(mergePricePane(legacyZOrders(MIXED_ORDER)))).toEqual([
    'over-high',
    'over-low',
    'over-top',
    'over-bottom',
    BARS_ROW_KEY,
    'under-top',
    'under-bottom',
    'under-high',
    'under-low',
  ]);
});

test('one drawing and one indicator on either side sit halfway between the bars and the drawing', () => {
  const heights = heightsOf(
    legacyZOrders({
      drawingsOverBars: [drawing('over')],
      drawingsUnderBars: [drawing('under')],
      indicatorsOverBars: ['over-only'],
      indicatorsUnderBars: ['under-only'],
    }),
  );

  expect(heights).toEqual({ over: 1024, 'over-only': 512, [BARS_ROW_KEY]: 0, 'under-only': -512, under: -1024 });
});

test('merging lists the highest row first', () => {
  const rows = [indicatorAt('middle', 0.5), drawingAt('top', 3), BARS_ROW, indicatorAt('under', -1)];

  expect(keysOf(mergePricePane(rows))).toEqual(['top', 'middle', BARS_ROW_KEY, 'under']);
});

test('a shared height keeps the drawing over the indicator, then the order the rows arrived in', () => {
  const rows = [indicatorAt('first', 1), drawingAt('drawn', 1), indicatorAt('second', 1)];

  expect(keysOf(mergePricePane(rows))).toEqual(['drawn', 'first', 'second']);
});

test('merging leaves the rows it was given alone', () => {
  const rows = [indicatorAt('low', -0.5), drawingAt('high', 2)];

  mergePricePane(rows);

  expect(keysOf(rows)).toEqual(['low', 'high']);
});

/** A drawing over the bars, the bars, and a drawing under them: the rows every move case crosses. */
const THREE_ROWS = mergePricePane([drawingAt('over', 2), BARS_ROW, drawingAt('under', -2)]);

test('a moved row keeps the place it landed in once the whole pane is renumbered', () => {
  const rows = mergePricePane([drawingAt('top', 4), drawingAt('second', 2), BARS_ROW, drawingAt('moved', -2)]);

  // 'moved' lands between 'top' and 'second', which renumbers the three rows over the bars from the top down.
  const moved = movedRowsOrFail(rows, 3, 1);

  expect(keysOf(moved)).toEqual(['top', 'moved', 'second', BARS_ROW_KEY]);
  expect(heightsOf(moved)).toEqual({ top: 3, moved: 2, second: 1, [BARS_ROW_KEY]: 0 });
});

test('the bars moved to the top are numbered 0, and every drawing under them below that', () => {
  const moved = movedRowsOrFail(THREE_ROWS, 1, 0);

  expect(keysOf(moved)).toEqual([BARS_ROW_KEY, 'over', 'under']);
  expect(heightsOf(moved)).toEqual({ [BARS_ROW_KEY]: 0, over: -1, under: -2 });
});

test('a move the rows cannot hold gives no heights', () => {
  expect(movedZOrders([BARS_ROW], 0, 0)).toBeUndefined();
  expect(movedZOrders(THREE_ROWS, 0, 3)).toBeUndefined();
  expect(movedZOrders(THREE_ROWS, -1, 0)).toBeUndefined();
});

test('a stored height is a whole number away from the bars, no further than the store keeps', () => {
  for (const height of [5, -5, 1_000_000, -1_000_000]) {
    expect(isStoredZOrder(height)).toBe(true);
  }
  for (const height of [0, 1.5, 1_000_001, Number.NaN, '3']) {
    expect(isStoredZOrder(height)).toBe(false);
  }
});

test('renumbering gives the rows whole heights around the bars and keeps their order', () => {
  const rows = mergePricePane([
    indicatorAt('over-top', 0.9),
    indicatorAt('over-low', 0.1),
    BARS_ROW,
    indicatorAt('under-top', -0.2),
    drawingAt('under-low', -7),
  ]);

  const renumbered = renumberZOrders(rows);

  expect(heightsOf(renumbered)).toEqual({
    'over-top': 2,
    'over-low': 1,
    [BARS_ROW_KEY]: 0,
    'under-top': -1,
    'under-low': -2,
  });
  expect(keysOf(renumbered)).toEqual(keysOf(rows));
});
