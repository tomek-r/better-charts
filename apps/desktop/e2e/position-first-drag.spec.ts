// A position that is not selected must catch the first press-and-drag on its body or either edge:
// the press selects it and the same gesture moves it, with no second press needed.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { FORECAST_MEASURE_SECTIONS, forecastMeasureRailGroup } from '../src/features/tools/forecastMeasureRailGroup';
import { chartDrawings, selectedDrawing } from './helpers/drawingToolbarPage';
import { clickAnchors, panePoint } from './helpers/drawingToolsPage';
import type { AnchorClick } from './helpers/drawingToolsPage';
import { ready } from './helpers/fixedRangeProfilePage';
import { chartPagePoint } from './helpers/indicatorPlotPage';
import type { PagePoint } from './helpers/indicatorPlotPage';
import { gotoWithStub } from './helpers/tauriStub';
import { pickRailTool } from './helpers/toolRailPage';

interface PositionToolCase {
  readonly toolName: string;
  readonly toolId: string;
}

const POSITION_TOOLS: readonly PositionToolCase[] = [
  { toolName: 'Long position', toolId: 'longPosition' },
  { toolName: 'Short position', toolId: 'shortPosition' },
];

/** One press places a position whose left side is bar slot 4 and leaves it selected. */
const POSITION_ANCHORS: AnchorClick[] = [[4, 0.5]];

/** A press left of the position, clear of its drawing, which leaves it unselected. */
const EMPTY_PRESS_SLOT = 1;
const EMPTY_PRESS_DOWN = 0.1;

/** How far the first drag travels, and the steps its pointer takes there. */
const DRAG_TRAVEL_PX = 30;
const DRAG_TRAVEL_STEPS = 5;

/** How far inside an edge the first press lands, so the press catches the edge from inside the box. */
const EDGE_PRESS_OFFSET_PX = 3;

/** A position's points: entry, right edge, stop and target, in the order the tool stores them. */
const ENTRY_POINT = 0;
const RIGHT_EDGE_POINT = 1;
const STOP_POINT = 2;
const TARGET_POINT = 3;
const POSITION_POINT_INDICES = [ENTRY_POINT, RIGHT_EDGE_POINT, STOP_POINT, TARGET_POINT] as const;

/** The chart rounds every price to this tick, so equal moves are compared at its resolution. */
const PRICE_TICK = 0.00001;
const SAME_MOVE_TOLERANCE = 1.5 * PRICE_TICK;
const MIN_BODY_MOVE = 2 * PRICE_TICK;

/** The one position on the chart: its point times and its prices, at a 0.00001 tick. */
interface PositionSnapshot {
  readonly times: readonly number[];
  readonly prices: readonly number[];
}

type PositionEdge = 'upper' | 'lower';

/** How a first drag of one edge presses and moves: inside the box at that edge, away from the body. */
interface EdgeDrag {
  readonly pressOffsetY: number;
  readonly travelY: number;
  readonly priceRises: boolean;
}

const EDGE_DRAGS: Record<PositionEdge, EdgeDrag> = {
  upper: { pressOffsetY: EDGE_PRESS_OFFSET_PX, travelY: -DRAG_TRAVEL_PX, priceRises: true },
  lower: { pressOffsetY: -EDGE_PRESS_OFFSET_PX, travelY: DRAG_TRAVEL_PX, priceRises: false },
};

function pointNumber(value: number | null, what: string): number {
  if (value === null) {
    throw new Error(`The position ${what} is missing`);
  }
  return value;
}

function pointPrice(value: string | null, what: string): number {
  if (value === null) {
    throw new Error(`The position ${what} is missing`);
  }
  return Number(value);
}

/** The one position on the chart: its point times and the prices its four points carry. */
async function positionSnapshot(page: Page): Promise<PositionSnapshot> {
  const drawings = await chartDrawings(page);
  const [drawing] = drawings;
  if (drawing === undefined || drawings.length !== 1) {
    throw new Error(`Expected one position drawing, found ${drawings.length}`);
  }
  return {
    times: drawing.points.map((point, index) => pointNumber(point.timeMs, `point ${index} time`)),
    prices: drawing.points.map((point, index) => pointPrice(point.price, `point ${index} price`)),
  };
}

function positionValue<T>(values: readonly T[], index: number, what: string): T {
  const value = values[index];
  if (value === undefined) {
    throw new Error(`The position has no ${what} ${index}`);
  }
  return value;
}

function timeAt(snapshot: PositionSnapshot, index: number): number {
  return positionValue(snapshot.times, index, 'time');
}

function priceAt(snapshot: PositionSnapshot, index: number): number {
  return positionValue(snapshot.prices, index, 'price');
}

/** The time halfway between the position's entry and its right edge. */
function middleTimeMs(snapshot: PositionSnapshot): number {
  return (timeAt(snapshot, ENTRY_POINT) + timeAt(snapshot, RIGHT_EDGE_POINT)) / 2;
}

/** The page point inside the body: the middle time, and the middle price between entry and target. */
async function bodyPressPoint(page: Page, snapshot: PositionSnapshot): Promise<PagePoint> {
  const middlePrice = (priceAt(snapshot, ENTRY_POINT) + priceAt(snapshot, TARGET_POINT)) / 2;
  return chartPagePoint(page, middleTimeMs(snapshot), middlePrice);
}

/** The level an edge stands on: the higher of stop and target for the upper edge, the lower otherwise. */
function edgePointIndex(snapshot: PositionSnapshot, edge: PositionEdge): number {
  const stop = priceAt(snapshot, STOP_POINT);
  const target = priceAt(snapshot, TARGET_POINT);
  const upperIndex = stop > target ? STOP_POINT : TARGET_POINT;
  if (edge === 'upper') {
    return upperIndex;
  }
  return upperIndex === STOP_POINT ? TARGET_POINT : STOP_POINT;
}

async function visibleRange(page: Page): Promise<unknown> {
  return page.evaluate(() => window.__chartTest!.visibleRange());
}

async function dragFirstPress(page: Page, press: PagePoint, travelY: number): Promise<void> {
  await page.mouse.move(press.x, press.y);
  await page.mouse.down();
  await page.mouse.move(press.x, press.y + travelY, { steps: DRAG_TRAVEL_STEPS });
  await page.mouse.up();
}

function pricesChangedAt(before: PositionSnapshot, after: PositionSnapshot, indices: readonly number[]): boolean {
  return indices.every((index) => priceAt(after, index) !== priceAt(before, index));
}

/** Waits until the drag has changed the prices at `indices`, and returns the settled position. */
async function waitForPriceChange(
  page: Page,
  before: PositionSnapshot,
  indices: readonly number[],
): Promise<PositionSnapshot> {
  await expect.poll(async () => pricesChangedAt(before, await positionSnapshot(page), indices)).toBe(true);
  return positionSnapshot(page);
}

/** Places a position through the rail, then clicks clear of it so the position is unselected. */
async function openUnselectedPosition(page: Page, toolName: string): Promise<void> {
  await gotoWithStub(page);
  await ready(page);
  await pickRailTool(page, forecastMeasureRailGroup(FORECAST_MEASURE_SECTIONS.forecasting), toolName);
  await clickAnchors(page, POSITION_ANCHORS);
  const emptyPoint = await panePoint(page, EMPTY_PRESS_SLOT, EMPTY_PRESS_DOWN);
  await page.mouse.click(emptyPoint.x, emptyPoint.y);
  await expect.poll(() => selectedDrawing(page)).toBeNull();
}

async function expectFirstBodyDragMovesWholePosition(page: Page, toolId: string): Promise<void> {
  const before = await positionSnapshot(page);
  const rangeBefore = await visibleRange(page);
  const press = await bodyPressPoint(page, before);

  await dragFirstPress(page, press, -DRAG_TRAVEL_PX);

  await expect.poll(async () => (await selectedDrawing(page))?.toolId).toBe(toolId);
  const after = await waitForPriceChange(page, before, POSITION_POINT_INDICES);
  expect(await chartDrawings(page)).toHaveLength(1);
  const moves = POSITION_POINT_INDICES.map((index) => priceAt(after, index) - priceAt(before, index));
  const firstMove = positionValue(moves, 0, 'move');
  for (const move of moves) {
    expect(Math.abs(move - firstMove)).toBeLessThanOrEqual(SAME_MOVE_TOLERANCE);
    expect(move).toBeGreaterThan(MIN_BODY_MOVE);
  }
  expect(await visibleRange(page)).toEqual(rangeBefore);
}

async function expectFirstEdgeDragMovesOneLevel(page: Page, edge: PositionEdge): Promise<void> {
  const before = await positionSnapshot(page);
  const rangeBefore = await visibleRange(page);
  const level = edgePointIndex(before, edge);
  const drag = EDGE_DRAGS[edge];
  const edgePoint = await chartPagePoint(page, middleTimeMs(before), priceAt(before, level));

  await dragFirstPress(page, { x: edgePoint.x, y: edgePoint.y + drag.pressOffsetY }, drag.travelY);

  const after = await waitForPriceChange(page, before, [level]);
  const levelPriceBefore = priceAt(before, level);
  const levelPrice = priceAt(after, level);
  if (drag.priceRises) {
    expect(levelPrice).toBeGreaterThan(levelPriceBefore);
  } else {
    expect(levelPrice).toBeLessThan(levelPriceBefore);
  }
  for (const index of POSITION_POINT_INDICES) {
    if (index !== level) {
      expect(priceAt(after, index)).toBe(priceAt(before, index));
    }
  }
  expect(await visibleRange(page)).toEqual(rangeBefore);
}

for (const { toolName, toolId } of POSITION_TOOLS) {
  test(`the first drag inside an unselected ${toolName} moves the whole position`, async ({ page }) => {
    await openUnselectedPosition(page, toolName);
    await expectFirstBodyDragMovesWholePosition(page, toolId);
  });

  test(`the first drag of an unselected ${toolName}'s upper edge moves that level alone`, async ({ page }) => {
    await openUnselectedPosition(page, toolName);
    await expectFirstEdgeDragMovesOneLevel(page, 'upper');
  });

  test(`the first drag of an unselected ${toolName}'s lower edge moves that level alone`, async ({ page }) => {
    await openUnselectedPosition(page, toolName);
    await expectFirstEdgeDragMovesOneLevel(page, 'lower');
  });
}
