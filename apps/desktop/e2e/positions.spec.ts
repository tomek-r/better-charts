import { expect, test } from '@playwright/test';
import type { ChartDrawingPoint } from '../src/features/chart/engine/drawings/drawingRecord';
import {
  resolveSettingInputValues,
  type SettingInputDefinition,
  type SettingValues,
} from '../src/features/chart/engine/settings/settingInputs';
import type {
  ChartDrawingPaintTarget,
  ChartDrawTarget,
  ChartTool,
  ChartToolAccountMoney,
  ChartToolHost,
} from '../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import { anchorFromPointer, fromDrawingPoint, type GeometricAnchor } from '../src/features/tools/geometry/anchorPoint';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import type { GeometricDrawingContext, GeometricHandle } from '../src/features/tools/geometry/pointDrawingTool';
import {
  paintPositionCards,
  paintPositionLabels,
  positionCardBoxes,
  type PositionCardSizes,
  type PositionLabelPaint,
} from '../src/features/tools/positions/positionLabelCards';
import { positionHandles, positionPaneOf, type PositionPane } from '../src/features/tools/positions/positionGeometry';
import type { PositionLabels, PositionMoneySign } from '../src/features/tools/positions/positionLabels';
import type { PositionSide } from '../src/features/tools/positions/positionLevels';
import { longPositionPlugin, shortPositionPlugin } from '../src/features/tools/positions/positionPlugins';
import type { BrokerSymbol } from '../src/shared/bridge/types';
import { MS_PER_SECOND } from '../src/shared/time/units';
import { expectEachPluginBuildsItsTool, FAKE_SYMBOL } from './helpers/fakeToolHost';
import {
  PANE_HEIGHT_PX,
  PANE_WIDTH_PX,
  PRICE_PRECISION,
  SLOT_WIDTH_PX,
  paneHostAxesOf,
  recordingCanvas,
  type PanePriceAxis,
} from './helpers/positionPane';

/**
 * The long position and the short position tools: the four anchors one press commits, the drag of each handle
 * and the limits it holds, the boxes a press catches and the error a refused placement reports. Pure Node, no
 * browser: every check drives a tool built from its plugin class.
 */

/** One position tool with the side it draws, as the rail ships the two of them. */
interface PositionToolPlugin {
  readonly plugin: ChartToolPlugin<string>;
  readonly side: PositionSide;
}

/** The price scale a check's host shows: a pane that spans prices, or one that spans none at all. */
type PositionPriceScale = 'spread' | 'flat';

/** A market quote as a host reports it: the symbol it belongs to and the two prices it carries. */
interface MarketQuote {
  readonly symbol: string;
  readonly bid: number;
  readonly ask: number;
}

/** A chart host for position specs, with the errors and the placed ids the tool reports. */
interface PositionHost {
  readonly host: ChartToolHost;
  readonly errors: string[];
  readonly placedIds: string[];
}

/** One position placed by a single press: the tool that holds it, the host it sits on and its anchors. */
interface PlacedPosition {
  readonly position: PositionToolPlugin;
  readonly tool: ChartTool;
  readonly host: ChartToolHost;
  readonly drawingId: string;
  readonly anchors: readonly GeometricAnchor[];
}

/** The drawings a tool holds: a tool that placed no position has none to read. */
type PositionDrawings = NonNullable<ChartTool['drawings']>;

/** The long position tool and its side, then the short one. */
const LONG_POSITION: PositionToolPlugin = { plugin: longPositionPlugin, side: 'long' };
const SHORT_POSITION: PositionToolPlugin = { plugin: shortPositionPlugin, side: 'short' };
const POSITION_TOOLS: readonly PositionToolPlugin[] = [LONG_POSITION, SHORT_POSITION];

/** The pane a position spec works on: ten one-minute bars twenty pixels apart over a 600×400 pane. */
const FIRST_BAR_SECONDS = 1_020;
const BAR_SECONDS = 60;
const BAR_MS = BAR_SECONDS * MS_PER_SECOND;
const BAR_COUNT = 10;

/** The smallest price step a position's level moves by: the last of the chart's price decimals. */
const TICK_SIZE = 1 / 10 ** PRICE_PRECISION;

/** The price every loaded bar sits at, flat, so no bar ever fills a position's entry. */
const BAR_PRICE = 100;

/** The price range the check's scale spans: price 0 at the pane's bottom edge and 400 at its top. */
const VISIBLE_PRICE_RANGE = PANE_HEIGHT_PX;

/** The 20% of that range a new stop and a new target sit away from the entry. */
const LEVEL_GAP = VISIBLE_PRICE_RANGE * 0.2;

/** The bar a press lands on, and the bar the chart completes its right edge on, five bars further right. */
const ENTRY_SLOT = 2;
const RIGHT_EDGE_SLOT = 7;

/** The entry's price at the middle of the visible range, and the stop and the target of a long position. */
const ENTRY_PRICE = PANE_HEIGHT_PX / 2;
const STOP_PRICE = ENTRY_PRICE - LEVEL_GAP;
const TARGET_PRICE = ENTRY_PRICE + LEVEL_GAP;

/** Two prices well outside those levels, one above a long target and one below a long stop. */
const ABOVE_LEVELS_PRICE = 320;
const BELOW_LEVELS_PRICE = 80;

/** A symbol the chart no longer shows, and the bid and ask a quote of it carries round the entry price. */
const OTHER_SYMBOL = 'OTHER.SYMBOL';
const QUOTE_BID = ENTRY_PRICE - 1;
const QUOTE_ASK = ENTRY_PRICE + 1;

/** A quote of one symbol at the check's own bid and ask: the prices a position reads its money at. */
function quoteOn(symbol: string): MarketQuote {
  return { symbol, bid: QUOTE_BID, ask: QUOTE_ASK };
}

/** The currency the account a position is sized on keeps its money in. */
const ACCOUNT_CURRENCY = 'USD';

/** What one tick of the shown symbol makes a lot and costs a lot, in the account's own currency. */
const TICK_VALUE = 0.01;

/** The smallest volume step the broker trades the shown symbol in: one hundredth of a lot. */
const VOLUME_STEP = 0.01;

/** The shown symbol's instrument: its tick values per lot in the account's currency, and its volume step. */
const POSITION_INSTRUMENT = {
  symbol: FAKE_SYMBOL,
  currencyProfit: ACCOUNT_CURRENCY,
  tickSize: TICK_SIZE,
  tickValueProfit: TICK_VALUE,
  tickValueLoss: TICK_VALUE,
  tickValueCurrency: ACCOUNT_CURRENCY,
  volumeStep: VOLUME_STEP,
} as unknown as BrokerSymbol;

/** The account behind the position: its currency, written with the chart's own price decimals. */
const ACCOUNT_MONEY: ChartToolAccountMoney = {
  currency: ACCOUNT_CURRENCY,
  currencyDigits: PRICE_PRECISION,
};

/** The price a drag inside every limit lands on, and the bar slot that drag lands on. */
const INSIDE_LIMITS_PRICE = 220;
const INSIDE_LIMITS_SLOT = ENTRY_SLOT + 1;

/** The bar slot a right edge is dragged to, two bars past the one the chart completes for it. */
const FURTHER_RIGHT_SLOT = 9;

/** How far a body drag carries every price of a position, in price units. */
const BODY_PRICE_TRAVEL = 50;

/** The anchors a position is stored as, in the order one press commits them. */
const ENTRY_ANCHOR = 0;
const RIGHT_EDGE_ANCHOR = 1;
const STOP_ANCHOR = 2;
const TARGET_ANCHOR = 3;

/** The ids of the handles a selected position offers. */
const ENTRY_HANDLE_ID = 'entry';
const RIGHT_EDGE_HANDLE_ID = 'rightEdge';
const STOP_HANDLE_ID = 'stop';
const TARGET_HANDLE_ID = 'target';

/** The rows a position keeps an account's size and the risk it takes in. */
const ACCOUNT_SIZE_INPUT_ID = 'accountSize';
const RISK_INPUT_ID = 'risk';

/** A decimal account size and a decimal risk: neither is a whole number, so each keeps its decimals. */
const DECIMAL_ACCOUNT_SIZE = 1234.5;
const DECIMAL_RISK = 2.5;

/** The pane x of a bar slot on the check's scale, and the pane y of a price. */
function paneXOf(slot: number): number {
  return slot * SLOT_WIDTH_PX;
}

function paneYOf(price: number): number {
  return PANE_HEIGHT_PX - price;
}

/** The time a loaded bar sits at, in whole milliseconds. */
function barTimeMsOf(slot: number): number {
  return (FIRST_BAR_SECONDS + slot * BAR_SECONDS) * MS_PER_SECOND;
}

/** The entry's bar time, and the bar time the chart completes the right edge on. */
const ENTRY_TIME_MS = barTimeMsOf(ENTRY_SLOT);
const RIGHT_EDGE_TIME_MS = barTimeMsOf(RIGHT_EDGE_SLOT);

/** One press on the third loaded bar at the entry price, the way the user places a position. */
const PRESS_POINT: PanePoint = { x: paneXOf(ENTRY_SLOT), y: paneYOf(ENTRY_PRICE) };

/** Pane points straight above and straight below a position's entry, well past either of its levels. */
const ABOVE_LEVELS: PanePoint = { x: paneXOf(ENTRY_SLOT), y: paneYOf(ABOVE_LEVELS_PRICE) };
const BELOW_LEVELS: PanePoint = { x: paneXOf(ENTRY_SLOT), y: paneYOf(BELOW_LEVELS_PRICE) };

/** A pane point inside the box the entry and the stop span, and one inside the entry and target box. */
const INSIDE_STOP_BOX: PanePoint = { x: 90, y: 240 };
const INSIDE_TARGET_BOX: PanePoint = { x: 90, y: 160 };

/** Where a body drag presses a position, and where it leaves it: BODY_PRICE_TRAVEL up the pane. */
const BODY_PRESS: PanePoint = INSIDE_STOP_BOX;
const BODY_MOVE: PanePoint = { x: BODY_PRESS.x, y: BODY_PRESS.y - BODY_PRICE_TRAVEL };

/** The middle of a position's box, clear of the handles at its left and right ends. */
const EDGE_PRESS_X = 90;

/** Pane points on the upper edge, just inside and just outside the box, and the same on the lower edge. */
const INSIDE_UPPER_EDGE: PanePoint = { x: EDGE_PRESS_X, y: 123 };
const OUTSIDE_UPPER_EDGE: PanePoint = { x: EDGE_PRESS_X, y: 117 };
const INSIDE_LOWER_EDGE: PanePoint = { x: EDGE_PRESS_X, y: 277 };
const OUTSIDE_LOWER_EDGE: PanePoint = { x: EDGE_PRESS_X, y: 283 };

/** Where an edge drag leaves the upper and the lower edge, and the prices at those points. */
const RAISED_UPPER_EDGE: PanePoint = { x: EDGE_PRESS_X, y: 100 };
const LOWERED_LOWER_EDGE: PanePoint = { x: EDGE_PRESS_X, y: 320 };
const RAISED_UPPER_PRICE = 300;
const LOWERED_LOWER_PRICE = 80;

/** A pane point right of the position's right edge, and one left of its entry, both level with its target box. */
const RIGHT_OF_EDGE: PanePoint = { x: 180, y: 160 };
const LEFT_OF_ENTRY: PanePoint = { x: 20, y: 160 };

/** A pane point past the right edge and above the target, and one inside every limit of the drawing. */
const BEYOND_EDGE_AND_TARGET: PanePoint = { x: 160, y: 80 };
const INSIDE_LIMITS: PanePoint = { x: paneXOf(INSIDE_LIMITS_SLOT), y: paneYOf(INSIDE_LIMITS_PRICE) };

/** Pane points a right edge handle is dragged to: left of the entry, and two bars past the newest edge. */
const LEFT_OF_THE_ENTRY: PanePoint = { x: paneXOf(0), y: paneYOf(ENTRY_PRICE) };
const FURTHER_RIGHT: PanePoint = { x: paneXOf(FURTHER_RIGHT_SLOT), y: paneYOf(ENTRY_PRICE) };

/** A pane point whose price leaves a long position's stop at zero, so the chart refuses the placement. */
const ZERO_STOP_PRESS: PanePoint = { x: paneXOf(ENTRY_SLOT), y: paneYOf(LEVEL_GAP) };

/** What a position host answers with: the price its bars sit at, and the market the chart shows. */
interface PositionHostAnswers {
  readonly scale?: PositionPriceScale;
  readonly barPrice?: number;
  readonly quote?: MarketQuote;
  readonly instrument?: BrokerSymbol;
  readonly accountMoney?: ChartToolAccountMoney;
}

/** The price mapping of a host's pane: a flat scale pins every price to the middle of the pane. */
function priceAxisOf(scale: PositionPriceScale): PanePriceAxis {
  if (scale === 'flat') {
    return { priceToY: () => PANE_HEIGHT_PX / 2, yToPrice: () => BAR_PRICE };
  }
  return { priceToY: (price: number) => paneYOf(price), yToPrice: (y: number) => PANE_HEIGHT_PX - y };
}

/** A chart host over ten flat one-minute bars, a 600×400 pane, the price scale and the market a check asks for. */
function positionHostOf(answers: PositionHostAnswers = {}): PositionHost {
  const { scale = 'spread', barPrice = BAR_PRICE, quote, instrument, accountMoney } = answers;
  const errors: string[] = [];
  const placedIds: string[] = [];
  const bars = Array.from({ length: BAR_COUNT }, (_bar, index) => ({
    time: FIRST_BAR_SECONDS + index * BAR_SECONDS,
    open: barPrice,
    high: barPrice,
    low: barPrice,
    close: barPrice,
    volume: 0,
  }));
  const series = { bars, intervalSeconds: BAR_SECONDS, firstBarSeconds: FIRST_BAR_SECONDS };
  const host = {
    ...paneHostAxesOf(series, priceAxisOf(scale)),
    currentMarket: {
      symbol: () => FAKE_SYMBOL,
      quote: () => quote,
      instrument: () => instrument,
      accountMoney: () => accountMoney,
    },
    requestRepaint: () => undefined,
    returnToDefaultTool: () => undefined,
    drawingShownOnTimeframe: () => true,
    notifyError: (message: string) => errors.push(message),
    drawingPlaced: (drawingId: string) => placedIds.push(drawingId),
    drawingsChanged: () => undefined,
  } as unknown as ChartToolHost;
  return { host, errors, placedIds };
}

/** One press and its release on the pane, the way the user places a position. */
function placePosition(tool: ChartTool, point: PanePoint): void {
  tool.pointerDown?.(point.x, point.y, 'startNewDrawing');
  tool.pointerUp?.('released');
}

/** The drawings of a tool that placed a position. */
function drawingsAfterPlacement(tool: ChartTool): PositionDrawings {
  const drawings = tool.drawings;
  if (drawings === undefined) {
    throw new Error('The position tool holds no drawings, so the position cannot be read.');
  }
  return drawings;
}

/** The anchor a stored point holds, for a position whose every anchor carries a time and a price. */
function storedAnchorOf(point: ChartDrawingPoint): GeometricAnchor {
  const anchor = fromDrawingPoint(point, 'timePrice');
  if (anchor === undefined) {
    throw new Error('A stored position anchor carries no time and no price.');
  }
  return anchor;
}

/** The anchors a position committed, read back from the points the tool stores under its id. */
function anchorsOf(drawings: PositionDrawings, drawingId: string): GeometricAnchor[] {
  const record = drawings.exportRecords().find((candidate) => candidate.id === drawingId);
  if (record === undefined) {
    throw new Error('The tool holds no drawing under the id the press reported.');
  }
  return record.points.map(storedAnchorOf);
}

/** A position placed with one press on a host the check built. */
function placedOnHost(position: PositionToolPlugin, host: ChartToolHost, point: PanePoint): PlacedPosition {
  const tool = new position.plugin.toolClass(host);
  placePosition(tool, point);
  const drawings = drawingsAfterPlacement(tool);
  const [drawingId] = drawings.drawingIds();
  if (drawingId === undefined) {
    throw new Error('The press placed no position to check.');
  }
  return { position, tool, host, drawingId, anchors: anchorsOf(drawings, drawingId) };
}

/** A position placed with one press on a fresh host. */
function placedPositionOf(position: PositionToolPlugin, point: PanePoint): PlacedPosition {
  return placedOnHost(position, positionHostOf().host, point);
}

/** The price an anchor holds, failing loudly on one that holds none. */
function priceOf(anchor: GeometricAnchor | undefined): number {
  if (anchor === undefined || !('price' in anchor)) {
    throw new Error('The anchor this check reads holds no price.');
  }
  return anchor.price;
}

/** The time an anchor holds, failing loudly on one that holds none. */
function timeOf(anchor: GeometricAnchor | undefined): number {
  if (anchor === undefined || !('timeMs' in anchor)) {
    throw new Error('The anchor this check reads holds no time.');
  }
  return anchor.timeMs;
}

/** The handles a selected position offers, in pane CSS px. */
function handlesOf(placed: PlacedPosition): GeometricHandle[] {
  const context: GeometricDrawingContext = {
    host: placed.host,
    drawingId: placed.drawingId,
    anchors: placed.anchors,
    settings: {},
    selected: true,
    hovered: false,
    isPreview: false,
  };
  return positionHandles(context, placed.position.side);
}

/** One handle's drag: the anchors the drag leaves when the pointer rests on a pane point. */
function dragHandle(placed: PlacedPosition, handleId: string, pointer: PanePoint): GeometricAnchor[] {
  const target = anchorFromPointer(placed.host, pointer.x, pointer.y, 'timePrice');
  const handle = handlesOf(placed).find((candidate) => candidate.id === handleId);
  if (target === null || handle === undefined) {
    throw new Error(`The selected position offers no ${handleId} handle to drag to that pane point.`);
  }
  return handle.onDrag(placed.anchors, target, placed.host.barSeries);
}

/** One body drag of a selected position through the tool: the anchors it leaves once the press is released. */
function dragBody(placed: PlacedPosition, press: PanePoint, move: PanePoint): GeometricAnchor[] {
  const drawings = drawingsAfterPlacement(placed.tool);
  drawings.select(placed.drawingId);
  if (placed.tool.pointerDown?.(press.x, press.y, 'editExistingDrawing') !== true) {
    throw new Error('The selected position catches no press on its body to drag.');
  }
  placed.tool.pointerMove?.(move.x, move.y);
  placed.tool.pointerUp?.('released');
  return anchorsOf(drawings, placed.drawingId);
}

/** The Inputs tab of a position tool, which its stored settings are resolved through. */
function positionInputsOf(plugin: ChartToolPlugin<string>): readonly SettingInputDefinition[] {
  const inputs: readonly SettingInputDefinition[] | undefined = plugin.inputs;
  if (inputs === undefined) {
    throw new Error('The position tool declares no inputs to resolve its settings with.');
  }
  return inputs;
}

test('each position plugin builds its tool from a bare chart host', () => {
  expectEachPluginBuildsItsTool(
    POSITION_TOOLS.map((position) => position.plugin),
    () => positionHostOf().host,
  );
});

test('one press commits the entry, the right edge, the stop and the target of either side', () => {
  const placedLong = placedPositionOf(LONG_POSITION, PRESS_POINT);
  expect(placedLong.anchors).toEqual([
    { timeMs: ENTRY_TIME_MS, price: ENTRY_PRICE },
    { timeMs: RIGHT_EDGE_TIME_MS, price: ENTRY_PRICE },
    { timeMs: ENTRY_TIME_MS, price: STOP_PRICE },
    { timeMs: ENTRY_TIME_MS, price: TARGET_PRICE },
  ]);
  const placedShort = placedPositionOf(SHORT_POSITION, PRESS_POINT);
  expect(placedShort.anchors).toEqual([
    { timeMs: ENTRY_TIME_MS, price: ENTRY_PRICE },
    { timeMs: RIGHT_EDGE_TIME_MS, price: ENTRY_PRICE },
    { timeMs: ENTRY_TIME_MS, price: TARGET_PRICE },
    { timeMs: ENTRY_TIME_MS, price: STOP_PRICE },
  ]);
});

test('a dragged entry stays inside the stop and the target and one bar left of the right edge', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const beyondEdge = dragHandle(placed, ENTRY_HANDLE_ID, BEYOND_EDGE_AND_TARGET);
  expect(timeOf(beyondEdge[ENTRY_ANCHOR])).toBe(RIGHT_EDGE_TIME_MS - BAR_MS);
  expect(priceOf(beyondEdge[ENTRY_ANCHOR])).toBeCloseTo(TARGET_PRICE - TICK_SIZE, 6);
  expect(beyondEdge.slice(1)).toEqual(placed.anchors.slice(1));

  const belowStop = dragHandle(placed, ENTRY_HANDLE_ID, BELOW_LEVELS);
  expect(priceOf(belowStop[ENTRY_ANCHOR])).toBeCloseTo(STOP_PRICE + TICK_SIZE, 6);

  const insideLimits = dragHandle(placed, ENTRY_HANDLE_ID, INSIDE_LIMITS);
  expect(insideLimits[ENTRY_ANCHOR]).toEqual({ timeMs: ENTRY_TIME_MS + BAR_MS, price: INSIDE_LIMITS_PRICE });
});

test('a dragged right edge stays at least one bar right of the entry', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const leftOfEntry = dragHandle(placed, RIGHT_EDGE_HANDLE_ID, LEFT_OF_THE_ENTRY);
  expect(leftOfEntry[RIGHT_EDGE_ANCHOR]).toEqual({ timeMs: ENTRY_TIME_MS + BAR_MS, price: ENTRY_PRICE });

  const furtherRight = dragHandle(placed, RIGHT_EDGE_HANDLE_ID, FURTHER_RIGHT);
  expect(furtherRight[RIGHT_EDGE_ANCHOR]).toEqual({ timeMs: barTimeMsOf(FURTHER_RIGHT_SLOT), price: ENTRY_PRICE });
});

test('a dragged stop stays on the stop side of the entry', () => {
  const placedLong = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const aboveEntry = dragHandle(placedLong, STOP_HANDLE_ID, ABOVE_LEVELS);
  expect(priceOf(aboveEntry[STOP_ANCHOR])).toBeCloseTo(ENTRY_PRICE - TICK_SIZE, 6);
  const belowEntry = dragHandle(placedLong, STOP_HANDLE_ID, BELOW_LEVELS);
  expect(priceOf(belowEntry[STOP_ANCHOR])).toBe(BELOW_LEVELS_PRICE);

  const placedShort = placedPositionOf(SHORT_POSITION, PRESS_POINT);
  const underTheEntry = dragHandle(placedShort, STOP_HANDLE_ID, BELOW_LEVELS);
  expect(priceOf(underTheEntry[STOP_ANCHOR])).toBeCloseTo(ENTRY_PRICE + TICK_SIZE, 6);
  const overTheEntry = dragHandle(placedShort, STOP_HANDLE_ID, ABOVE_LEVELS);
  expect(priceOf(overTheEntry[STOP_ANCHOR])).toBe(ABOVE_LEVELS_PRICE);
});

test('a dragged target stays on the target side of the entry', () => {
  const placedLong = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const belowEntry = dragHandle(placedLong, TARGET_HANDLE_ID, BELOW_LEVELS);
  expect(priceOf(belowEntry[TARGET_ANCHOR])).toBeCloseTo(ENTRY_PRICE + TICK_SIZE, 6);
  const aboveEntry = dragHandle(placedLong, TARGET_HANDLE_ID, ABOVE_LEVELS);
  expect(priceOf(aboveEntry[TARGET_ANCHOR])).toBe(ABOVE_LEVELS_PRICE);

  const placedShort = placedPositionOf(SHORT_POSITION, PRESS_POINT);
  const overTheEntry = dragHandle(placedShort, TARGET_HANDLE_ID, ABOVE_LEVELS);
  expect(priceOf(overTheEntry[TARGET_ANCHOR])).toBeCloseTo(ENTRY_PRICE - TICK_SIZE, 6);
  const underTheEntry = dragHandle(placedShort, TARGET_HANDLE_ID, BELOW_LEVELS);
  expect(priceOf(underTheEntry[TARGET_ANCHOR])).toBe(BELOW_LEVELS_PRICE);
});

test('a placement whose stop would sit at or below zero reports why and commits nothing', () => {
  const world = positionHostOf();
  const tool = new longPositionPlugin.toolClass(world.host);
  placePosition(tool, ZERO_STOP_PRESS);
  expect(world.errors).toHaveLength(1);
  const [refusal] = world.errors;
  expect(refusal).toContain('below zero');
  expect(drawingsAfterPlacement(tool).drawingIds()).toEqual([]);
  expect(world.placedIds).toEqual([]);
});

test('a placement on a chart with no price range reports why and commits nothing', () => {
  const world = positionHostOf({ scale: 'flat' });
  const tool = new shortPositionPlugin.toolClass(world.host);
  placePosition(tool, PRESS_POINT);
  expect(world.errors).toHaveLength(1);
  const [refusal] = world.errors;
  expect(refusal).toContain('price range');
  expect(drawingsAfterPlacement(tool).drawingIds()).toEqual([]);
  expect(world.placedIds).toEqual([]);
});

test('a press inside either box selects the position, and one right of the edge misses', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const drawings = drawingsAfterPlacement(placed.tool);
  expect(drawings.hits(placed.drawingId, INSIDE_STOP_BOX.x, INSIDE_STOP_BOX.y)).toBe(true);
  expect(drawings.hits(placed.drawingId, INSIDE_TARGET_BOX.x, INSIDE_TARGET_BOX.y)).toBe(true);
  expect(drawings.hits(placed.drawingId, RIGHT_OF_EDGE.x, RIGHT_OF_EDGE.y)).toBe(false);
  expect(drawings.hits(placed.drawingId, LEFT_OF_ENTRY.x, LEFT_OF_ENTRY.y)).toBe(false);
});

test('a body drag moves every price of a position alike', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const moved = dragBody(placed, BODY_PRESS, BODY_MOVE);
  const travels = moved.map((anchor, index) => priceOf(anchor) - priceOf(placed.anchors[index]));
  for (const travel of travels) {
    expect(travel).toBeCloseTo(BODY_PRICE_TRAVEL, 6);
  }
  expect(timeOf(moved[ENTRY_ANCHOR])).toBe(ENTRY_TIME_MS);
});

/** Drags a placed position off a point on one edge and asserts only the level that edge stands on moved. */
function expectEdgeDragMovesOneLevel(
  position: PositionToolPlugin,
  press: PanePoint,
  move: PanePoint,
  movedAnchor: number,
  expectedPrice: number,
) {
  const placed = placedPositionOf(position, PRESS_POINT);
  const anchors = dragBody(placed, press, move);

  expect(priceOf(anchors[movedAnchor])).toBeCloseTo(expectedPrice, 6);
  expect(anchors.filter((_, index) => index !== movedAnchor)).toEqual(
    placed.anchors.filter((_, index) => index !== movedAnchor),
  );
}

test('a drag of the upper edge moves the level it stands on alone', () => {
  for (const press of [INSIDE_UPPER_EDGE, OUTSIDE_UPPER_EDGE]) {
    expectEdgeDragMovesOneLevel(LONG_POSITION, press, RAISED_UPPER_EDGE, TARGET_ANCHOR, RAISED_UPPER_PRICE);
    expectEdgeDragMovesOneLevel(SHORT_POSITION, press, RAISED_UPPER_EDGE, STOP_ANCHOR, RAISED_UPPER_PRICE);
  }
});

test('a drag of the lower edge moves the level it stands on alone', () => {
  for (const press of [INSIDE_LOWER_EDGE, OUTSIDE_LOWER_EDGE]) {
    expectEdgeDragMovesOneLevel(LONG_POSITION, press, LOWERED_LOWER_EDGE, STOP_ANCHOR, LOWERED_LOWER_PRICE);
    expectEdgeDragMovesOneLevel(SHORT_POSITION, press, LOWERED_LOWER_EDGE, TARGET_ANCHOR, LOWERED_LOWER_PRICE);
  }
});

test('an edge drag stops one tick from the entry', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const anchors = dragBody(placed, INSIDE_UPPER_EDGE, LOWERED_LOWER_EDGE);

  expect(priceOf(anchors[TARGET_ANCHOR])).toBeCloseTo(ENTRY_PRICE + TICK_SIZE, 6);
});

test('a press just outside an edge misses a position that is not selected', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const drawings = drawingsAfterPlacement(placed.tool);
  drawings.select(null);

  expect(drawings.hits(placed.drawingId, OUTSIDE_UPPER_EDGE.x, OUTSIDE_UPPER_EDGE.y)).toBe(false);
});

test('a position keeps a decimal account size and a decimal risk', () => {
  const values = resolveSettingInputValues(positionInputsOf(LONG_POSITION.plugin), {
    [ACCOUNT_SIZE_INPUT_ID]: DECIMAL_ACCOUNT_SIZE,
    [RISK_INPUT_ID]: DECIMAL_RISK,
  });
  expect(values[ACCOUNT_SIZE_INPUT_ID]).toBe(DECIMAL_ACCOUNT_SIZE);
  expect(values[RISK_INPUT_ID]).toBe(DECIMAL_RISK);
});

/** The card sizes a placement case hands the card layout; the painter measures its own from the writing. */
const CARD_SIZES: PositionCardSizes = {
  target: { width: 120, height: 23 },
  stop: { width: 110, height: 23 },
  middle: { width: 140, height: 38 },
};

/** The account sizing a position's label cards are painted from, as its inputs declare it. */
const DEFAULT_LABEL_SIZING: PositionLabelPaint['sizing'] = {
  accountSize: 1000,
  risk: { basis: 'percent', value: 25 },
  leverage: 10000,
};

/** The translucent level fills a position's cards make opaque. */
const LEVEL_CARD_COLOURS = { target: '#08998133', stop: '#f2364533' };

/** A placed position's pane geometry, failing loudly while its anchors name no place on the pane. */
function paneOfPlaced(placed: PlacedPosition): PositionPane {
  const pane = positionPaneOf(placed.host, placed.position.side, placed.anchors);
  if (pane === undefined) {
    throw new Error('The placed position names no pane geometry to place its cards on.');
  }
  return pane;
}

/** A pane geometry carrying only the lines the label cards read, with empty level boxes. */
function cardPaneOf(entryX: number, rightEdgeX: number, entryY: number, stopY: number, targetY: number): PositionPane {
  const emptyBox = { left: 0, right: 0, top: 0, bottom: 0 };
  return { entryX, entryY, rightEdgeX, stopY, targetY, stopBox: emptyBox, targetBox: emptyBox };
}

/** A paint target over a recording context: a position's cards paint on the pane's own canvas. */
function cardTargetOf(context: CanvasRenderingContext2D): ChartDrawingPaintTarget {
  return { context } as unknown as ChartDrawingPaintTarget;
}

/** The drawing state and settings a card paint case writes a position's labels for. */
interface PositionCardState {
  readonly selected: boolean;
  readonly hovered?: boolean;
  readonly settings?: SettingValues;
}

/** A drawing context for a card paint case: the placed position's anchors under the case's state. */
function cardContextOf(placed: PlacedPosition, state: PositionCardState): GeometricDrawingContext {
  return {
    host: placed.host,
    drawingId: placed.drawingId,
    anchors: placed.anchors,
    settings: state.settings ?? {},
    selected: state.selected,
    hovered: state.hovered ?? false,
    isPreview: false,
  };
}

/** The labels a card colour case paints, with the money sign the case names. */
function labelsWithMoney(money: PositionMoneySign): PositionLabels {
  return {
    target: 'Target: 2.00 (2.000%)',
    stop: 'Stop: 1.00 (1.000%)',
    middleLines: ['Open P&L: 50.00 USD, Qty: 25 lots', 'Risk/reward ratio: 2.00'],
    middleMoney: money,
  };
}

/** The default account sizing and level colours a label paint case hands the card painter. */
function labelPaintOf(): PositionLabelPaint {
  return {
    sizing: DEFAULT_LABEL_SIZING,
    targetColor: LEVEL_CARD_COLOURS.target,
    stopColor: LEVEL_CARD_COLOURS.stop,
  };
}

/** The rows a position's three cards write for one drawing state of the placed position. */
function cardRowsOf(placed: PlacedPosition, state: PositionCardState): readonly string[] {
  const { context, texts } = recordingCanvas();
  paintPositionLabels(
    cardTargetOf(context),
    cardContextOf(placed, state),
    placed.position.side,
    paneOfPlaced(placed),
    labelPaintOf(),
  );
  return texts.map((text) => text.text);
}

/** Whether the three cards paint for one drawing state of the placed position. */
function cardsPaintedFor(placed: PlacedPosition, state: PositionCardState): boolean {
  return cardRowsOf(placed, state).length > 0;
}

test('a long position places its target and stop cards clear of their lines and its middle on the entry line', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const page = placed.host.geometry.viewport().chartRect;
  const boxes = positionCardBoxes(paneOfPlaced(placed), CARD_SIZES, page);
  expect(boxes.target).toEqual({ left: 30, top: 93, width: 120, height: 23 });
  expect(boxes.stop).toEqual({ left: 35, top: 284, width: 110, height: 23 });
  expect(boxes.middle).toEqual({ left: 20, top: 181, width: 140, height: 38 });
});

test('a short position places its target below the entry and its stop above it', () => {
  const placed = placedPositionOf(SHORT_POSITION, PRESS_POINT);
  const page = placed.host.geometry.viewport().chartRect;
  const boxes = positionCardBoxes(paneOfPlaced(placed), CARD_SIZES, page);
  expect(boxes.target).toEqual({ left: 30, top: 284, width: 120, height: 23 });
  expect(boxes.stop).toEqual({ left: 35, top: 93, width: 110, height: 23 });
  expect(boxes.middle).toEqual({ left: 20, top: 181, width: 140, height: 38 });
});

test('a card at the pane edge is held inside the pane', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const page = placed.host.geometry.viewport().chartRect;
  const topLeft = positionCardBoxes(cardPaneOf(0, 40, 10, 300, 2), CARD_SIZES, page);
  expect(topLeft.target.left).toBe(0);
  expect(topLeft.target.top).toBe(0);
  const bottomRight = positionCardBoxes(cardPaneOf(560, 600, 390, 398, 100), CARD_SIZES, page);
  expect(bottomRight.stop.left).toBe(PANE_WIDTH_PX - CARD_SIZES.stop.width);
  expect(bottomRight.stop.top).toBe(PANE_HEIGHT_PX - CARD_SIZES.stop.height);
});

test('a position middle card takes the gain, loss and no-money colours and the level cards their opaque fills', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const pane = paneOfPlaced(placed);
  const colours = [
    { money: 'gain' as const, background: '#089981' },
    { money: 'loss' as const, background: '#f23645' },
    { money: 'none' as const, background: '#808080' },
  ];
  for (const { money, background } of colours) {
    const { context, boxes } = recordingCanvas();
    paintPositionCards(
      cardTargetOf(context),
      cardContextOf(placed, { selected: true }),
      labelsWithMoney(money),
      pane,
      LEVEL_CARD_COLOURS,
    );
    expect(boxes.map((box) => box.color)).toEqual(['#089981', '#f23645', background]);
  }
});

test('a position card writes its rows in the drawing text colour and font size', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const { context, texts, boxes } = recordingCanvas();
  paintPositionCards(
    cardTargetOf(context),
    cardContextOf(placed, { selected: true, settings: { textColor: '#123456', fontSize: 10 } }),
    labelsWithMoney('gain'),
    paneOfPlaced(placed),
    LEVEL_CARD_COLOURS,
  );
  expect(texts.map((text) => text.text)).toEqual([
    'Target: 2.00 (2.000%)',
    'Stop: 1.00 (1.000%)',
    'Open P&L: 50.00 USD, Qty: 25 lots',
    'Risk/reward ratio: 2.00',
  ]);
  expect(texts.every((text) => text.color === '#123456')).toBe(true);
  // A 10 px row is 12.5 px tall: one row takes 20.5 px and two rows take 33 px including the padding.
  expect(boxes[0]?.height).toBe(20.5);
  expect(boxes[2]?.height).toBe(33);
});

test('a position shows its labels while selected, hovered or always, and hides them otherwise', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  expect(cardsPaintedFor(placed, { selected: false, hovered: false })).toBe(false);
  expect(cardsPaintedFor(placed, { selected: true })).toBe(true);
  expect(cardsPaintedFor(placed, { selected: false, hovered: true })).toBe(true);
  expect(cardsPaintedFor(placed, { selected: false, settings: { alwaysShowStats: true } })).toBe(true);
});

test('the compact stats switch writes a position labels in their compact form', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  const { context, texts, boxes } = recordingCanvas();
  paintPositionLabels(
    cardTargetOf(context),
    cardContextOf(placed, { selected: true, settings: { compactStats: true } }),
    placed.position.side,
    paneOfPlaced(placed),
    labelPaintOf(),
  );
  expect(texts.map((text) => text.text)).toEqual([
    '80.00 (40.000%)',
    '80.00 (40.000%)',
    'Quantity unknown: no broker tick value yet',
    '1.00',
  ]);
  expect(boxes[2]?.color).toBe('#808080');
});

/** The rows a selected position's cards write on a host the check built, placed at the press point. */
function selectedCardRowsOf(host: ChartToolHost): readonly string[] {
  return cardRowsOf(placedOnHost(LONG_POSITION, host, PRESS_POINT), { selected: true });
}

/**
 * A host whose bars fill the position's entry and whose market prices the shown symbol's lots: its size is
 * known, so only the price it shows its money at is left for a quote to bring.
 */
function moneyHostOf(quote?: MarketQuote): PositionHost {
  return positionHostOf({
    barPrice: ENTRY_PRICE,
    quote,
    instrument: POSITION_INSTRUMENT,
    accountMoney: ACCOUNT_MONEY,
  });
}

/** The words the one row of a position's cards that names its quantity writes them with. */
const QUANTITY_MARKER = 'Qty:';

/** The row of a position's cards that names its quantity, failing loudly while the case wrote no such row. */
function moneyRowOf(rows: readonly string[]): string {
  const row = rows.find((text) => text.includes(QUANTITY_MARKER));
  if (row === undefined) {
    throw new Error('The position’s cards wrote no row naming their quantity.');
  }
  return row;
}

test('a quote left from another symbol reads as no quote and writes the no price yet line', () => {
  const staleQuoteRows = selectedCardRowsOf(moneyHostOf(quoteOn(OTHER_SYMBOL)).host);
  expect(staleQuoteRows).toEqual(selectedCardRowsOf(moneyHostOf().host));
  const staleMoneyRow = moneyRowOf(staleQuoteRows);
  expect(staleMoneyRow).toContain('no price yet');
  expect(staleMoneyRow).toContain(QUANTITY_MARKER);

  const ownQuoteMoneyRow = moneyRowOf(selectedCardRowsOf(moneyHostOf(quoteOn(FAKE_SYMBOL)).host));
  expect(ownQuoteMoneyRow).not.toContain('no price yet');
  expect(ownQuoteMoneyRow).toContain(ACCOUNT_CURRENCY);
});

/** The prices a position marks on the price axis: its entry, its stop and its target. */
const POSITION_TAG_COUNT = 3;

/** The texts a selected position's price-axis tags write for its stop, entry and target, ascending. */
const POSITION_TAG_TEXTS = ['120', '200', '280'];

/** The viewport a price-axis pass reads: the pane's box with the scale's own price-to-pane-y mapping. */
function priceAxisViewportOf(geometry: ChartToolHost['geometry']): ChartDrawTarget['viewport'] {
  return { ...geometry.viewport(), priceToY: (price: number) => geometry.priceToY(price) };
}

/** A price-axis paint pass over the chart's own viewport and scale, on the recording canvas. */
function axisTargetOf(placed: PlacedPosition, context: CanvasRenderingContext2D): ChartDrawTarget {
  const { geometry } = placed.host;
  return {
    context,
    layer: { depth: 'belowTradingOverlays', surface: 'priceAxis' },
    viewport: priceAxisViewportOf(geometry),
    geometry,
  } as unknown as ChartDrawTarget;
}

/** The texts one price-axis pass of a position tool writes: one tag per price it marks on the axis. */
function axisTagTextsOf(placed: PlacedPosition): readonly string[] {
  const { context, texts } = recordingCanvas();
  placed.tool.draw?.(axisTargetOf(placed, context));
  return texts.map((text) => text.text);
}

test('a selected position tags its entry, its stop and its target on the price axis', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  drawingsAfterPlacement(placed.tool).select(placed.drawingId);
  const tagTexts = [...axisTagTextsOf(placed)].sort();

  expect(tagTexts).toHaveLength(POSITION_TAG_COUNT);
  expect(tagTexts).toEqual(POSITION_TAG_TEXTS);
});

test('a position that is not selected tags no price on the price axis', () => {
  const placed = placedPositionOf(LONG_POSITION, PRESS_POINT);
  expect(axisTagTextsOf(placed)).toEqual([]);
});
