import {
  legacyZOrders,
  mergePricePane,
  renumberZOrders,
  zOrderAfterMove,
  type LegacyDrawingRef,
  type LegacyPricePaneOrder,
  type PricePaneItem,
  type PricePaneRef,
} from '../src/features/chart/engine/surface/pricePaneOrder';
import { expect, test } from '@playwright/test';

/**
 * The price pane's one z-order model: the height every row — a drawing, an indicator or the bars — paints at, how the
 * rows merge into one list, where a moved row lands and how the caller renumbers once a gap is too narrow to halve.
 * The heights follow the two orders the app keeps today (the chart's layer list and the indicators' saved order with
 * their side of the bars), so the model can take over from them without a row moving on screen.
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
    'over-low': 1,
    'over-high': 2,
    'over-top': 2 / 3,
    'over-bottom': 1 / 3,
    [BARS_ROW_KEY]: 0,
    'under-top': -1 / 3,
    'under-bottom': -2 / 3,
    'under-low': -2,
    'under-high': -1,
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

  expect(heights).toEqual({ over: 1, 'over-only': 1 / 2, [BARS_ROW_KEY]: 0, 'under-only': -1 / 2, under: -1 });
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

test('a row moved into a gap takes the height halfway between its neighbours', () => {
  const rows = mergePricePane([drawingAt('top', 4), drawingAt('second', 2), BARS_ROW, drawingAt('moved', -2)]);

  // 'moved' lands between 'top' at 4 and 'second' at 2.
  expect(zOrderAfterMove(rows, 3, 1)).toBe(3);
});

test('a row moved to the top takes one past the row below it', () => {
  expect(zOrderAfterMove(THREE_ROWS, 2, 0)).toBe(3);
});

test('a row moved to the bottom takes one under the row above it', () => {
  const rows = mergePricePane([BARS_ROW, indicatorAt('under-top', -0.5), indicatorAt('under-bottom', -1)]);

  expect(zOrderAfterMove(rows, 1, 2)).toBe(-2);
});

test('a row moved across the price bars lands on the other side of them', () => {
  // 'under' had -2 and now stands between the bars at 0 and 'over' at 2; 'over' ends under the bars instead of over.
  expect(zOrderAfterMove(THREE_ROWS, 2, 1)).toBe(1);
  expect(zOrderAfterMove(THREE_ROWS, 0, 2)).toBe(-3);
});

test('a gap too narrow for another height asks the caller to renumber', () => {
  const rows = mergePricePane([
    indicatorAt('top', 1),
    indicatorAt('second', 1 - 2 ** -21),
    BARS_ROW,
    indicatorAt('moved', -1),
  ]);

  // The narrowest gap a move may halve is 2^-20, and 'top' and 'second' sit closer together than that.
  expect(zOrderAfterMove(rows, 3, 1)).toBeUndefined();
});

test('a move the rows cannot hold gives no height', () => {
  expect(zOrderAfterMove([BARS_ROW], 0, 0)).toBeUndefined();
  expect(zOrderAfterMove([BARS_ROW, drawingAt('over', 1)], 2, 0)).toBeUndefined();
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
