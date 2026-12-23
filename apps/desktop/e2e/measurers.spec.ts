import { expect, test } from '@playwright/test';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type { ChartDrawTarget, ChartTool } from '../src/features/chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { dateAndPriceRangePlugin } from '../src/features/tools/measurers/dateAndPriceRangePlugin';
import { dateRangePlugin } from '../src/features/tools/measurers/dateRangePlugin';
import { priceRangePlugin } from '../src/features/tools/measurers/priceRangePlugin';
import { showPriceRange } from '../src/features/tools/measurers/rangeMeasures';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/**
 * The three range measurers as tools: the two presses that place one, the pane points it catches and the card
 * it writes its measures in. Pure Node, no browser: every check drives a tool built from its plugin class.
 */

/** The measurers this file drives: one per axis a range spans, the three the rail ships. */
const MEASURERS: readonly ChartToolPlugin[] = [priceRangePlugin, dateRangePlugin, dateAndPriceRangePlugin];

/** The pane the preview host lays out, in pane CSS px: the edges a card is held inside. */
const PANE_WIDTH_PX = 600;
const PANE_HEIGHT_PX = 400;

/** The pane point of a range's earlier, lower end: the second loaded bar at price 100. */
const LOWER_EARLIER_ANCHOR: PanePoint = { x: 20, y: 300 };

/** The pane point of a range's later, higher end: the fourth loaded bar at price 300. */
const HIGHER_LATER_ANCHOR: PanePoint = { x: 60, y: 100 };

/** How far inside the pane's edge an edge case's anchor sits, where a card would otherwise paint outside it. */
const ANCHOR_EDGE_INSET_PX = 2;

/** The first loaded bar against the pane's bottom edge: the earlier end of a range drawn into the corner. */
const BOTTOM_EDGE_EARLIER_ANCHOR: PanePoint = { x: 0, y: PANE_HEIGHT_PX - ANCHOR_EDGE_INSET_PX };

/** The fourth loaded bar against the pane's top edge: the later end of that range. */
const TOP_EDGE_LATER_ANCHOR: PanePoint = { x: 60, y: ANCHOR_EDGE_INSET_PX };

/** The fourth loaded bar against the pane's bottom edge, where a card below the second anchor would leave it. */
const BOTTOM_EDGE_LATER_ANCHOR: PanePoint = { x: 60, y: PANE_HEIGHT_PX - ANCHOR_EDGE_INSET_PX };

/** A pane point inside the band a price range fills, clear of its price borders and of its arrow. */
const INSIDE_BAND_POINT: PanePoint = { x: 27, y: 200 };

/** A pane point right of the anchors a price range is drawn between, level with the middle of that range. */
const RIGHT_OF_ANCHORS_POINT: PanePoint = { x: 200, y: 200 };

/** A pane point above the anchors a date range is drawn between. */
const ABOVE_ANCHORS_POINT: PanePoint = { x: 40, y: 50 };

/** One pane point on the vertical arrow of a range of both, and one on its horizontal arrow. */
const ON_VERTICAL_ARROW_POINT: PanePoint = { x: 40, y: 130 };
const ON_HORIZONTAL_ARROW_POINT: PanePoint = { x: 25, y: 200 };

/** The band row of a range, whose switch decides whether a point between its lines catches it. */
const BAND_VISIBLE_SWITCH = 'background.visible';

/** The switches that reach a price range sideways and a date range upwards, as their Inputs tab names them. */
const EXTEND_RIGHT_SWITCH = 'extendRight';
const EXTEND_TOP_SWITCH = 'extendTop';

/** The settings that hide a range's band, leaving only the lines and the arrows it draws to catch a point. */
const HIDDEN_BAND: SettingValues = { [BAND_VISIBLE_SWITCH]: false };

/** The settings that turn a price range's price change row on, so its card has a row to write. */
const PRICE_ROW_SHOWN: SettingValues = { [showPriceRange]: true };

/** How wide the recording canvas measures one character of a card's writing, in pane CSS px. */
const ROW_CHARACTER_WIDTH_PX = 7;

/** The box a range's card fills on the pane, in pane CSS px, as its painter drew it. */
interface PaintedCard {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** What a card's painter reaches for and no check here reads: every call swallowed, every read as zero. */
const INERT_CANVAS_VALUE: unknown = new Proxy(() => undefined, {
  get: (_canvas, property) => (property === Symbol.toPrimitive ? () => 0 : INERT_CANVAS_VALUE),
  apply: () => INERT_CANVAS_VALUE,
});

/** The drawings a tool holds once it placed a range: the only way a check here reaches that range. */
type ToolDrawings = NonNullable<ChartTool['drawings']>;

/** One measurer's tool with a range placed on it, the id the tool holds it under and the measurer it came from. */
interface PlacedRange {
  readonly measurer: ChartToolPlugin<string>;
  readonly tool: ChartTool;
  readonly drawingId: string;
}

/** A canvas context recording the box a card fills, measuring its writing and swallowing every other call. */
function cardRecordingContext(): { context: CanvasRenderingContext2D; cards: PaintedCard[] } {
  const cards: PaintedCard[] = [];
  const canvas: Record<string | symbol, unknown> = {
    measureText: (text: string) => ({ width: text.length * ROW_CHARACTER_WIDTH_PX }),
    roundRect: (left: number, top: number, width: number, height: number) => {
      cards.push({ left, top, width, height });
    },
  };
  const context = new Proxy(canvas, { get: (target, key) => (key in target ? target[key] : INERT_CANVAS_VALUE) });
  return { context: context as unknown as CanvasRenderingContext2D, cards };
}

/** The drawings a tool holds, failing loudly on a tool that holds none: every check here placed a range. */
function drawingsOf(tool: ChartTool): ToolDrawings {
  if (tool.drawings === undefined) {
    throw new Error('The tool holds no drawings, so the range this check placed cannot be read.');
  }
  return tool.drawings;
}

/** The two presses that place a range between two pane points, the way the user places one. */
function pressRange(tool: ChartTool, first: PanePoint, second: PanePoint): void {
  for (const press of [first, second]) {
    tool.pointerDown?.(press.x, press.y, 'startNewDrawing');
    tool.pointerUp?.('released');
  }
}

/** The one drawing id the two presses leave behind, and a failure while they leave none or more. */
function soleDrawingIdOf(tool: ChartTool): string {
  const drawingIds = drawingsOf(tool).drawingIds();
  const [drawingId] = drawingIds;
  if (drawingId === undefined || drawingIds.length !== 1) {
    throw new Error(`The two presses placed ${drawingIds.length} ranges instead of one.`);
  }
  return drawingId;
}

/** One measurer's tool with a range placed between two pane points. */
function placedRangeOf(measurer: ChartToolPlugin<string>, first: PanePoint, second: PanePoint): PlacedRange {
  const tool = new measurer.toolClass(createPreviewToolHost());
  pressRange(tool, first, second);
  return { measurer, tool, drawingId: soleDrawingIdOf(tool) };
}

/** The settings a placed range is painted and hit-tested by: its measurer's defaults, then the named values. */
function setRangeSettings(placed: PlacedRange, overrides: SettingValues): void {
  const defaults = resolveSettingValues(placed.measurer, undefined);
  drawingsOf(placed.tool).setSettings(placed.drawingId, { ...defaults, ...overrides });
}

/** Whether a placed range catches a pane point: its tool's hit test lands on the placed drawing there. */
function catchesPoint(placed: PlacedRange, point: PanePoint): boolean {
  return drawingsOf(placed.tool).hits(placed.drawingId, point.x, point.y);
}

/** The cards one draw pass of a placed range paints, under the named settings. */
function cardsOf(placed: PlacedRange, overrides: SettingValues): readonly PaintedCard[] {
  setRangeSettings(placed, overrides);
  const recording = cardRecordingContext();
  const target = {
    context: recording.context,
    layer: { surface: 'pane', depth: 'belowTradingOverlays' },
    isDark: false,
    pixelRatio: 1,
  } as unknown as ChartDrawTarget;
  placed.tool.drawDrawing?.(target, placed.drawingId);
  return recording.cards;
}

/** The one card a placed range paints for the price change row it was given. */
function soleCardOf(placed: PlacedRange): PaintedCard {
  const [card] = cardsOf(placed, PRICE_ROW_SHOWN);
  if (card === undefined) {
    throw new Error('The placed range painted no card for its price change row.');
  }
  return card;
}

test('two presses place each measurer as one drawing', () => {
  for (const measurer of MEASURERS) {
    const tool = new measurer.toolClass(createPreviewToolHost());
    pressRange(tool, LOWER_EARLIER_ANCHOR, HIGHER_LATER_ANCHOR);
    expect(drawingsOf(tool).drawingIds()).toHaveLength(1);
  }
});

test('a price range catches a pane point inside the band it fills', () => {
  const placed = placedRangeOf(priceRangePlugin, LOWER_EARLIER_ANCHOR, HIGHER_LATER_ANCHOR);
  expect(catchesPoint(placed, INSIDE_BAND_POINT)).toBe(true);
});

test('a price range that extends right catches a pane point right of its anchors', () => {
  const placed = placedRangeOf(priceRangePlugin, LOWER_EARLIER_ANCHOR, HIGHER_LATER_ANCHOR);
  expect(catchesPoint(placed, RIGHT_OF_ANCHORS_POINT)).toBe(false);
  setRangeSettings(placed, { [EXTEND_RIGHT_SWITCH]: true });
  expect(catchesPoint(placed, RIGHT_OF_ANCHORS_POINT)).toBe(true);
});

test('a date range that extends top catches a pane point above its anchors', () => {
  const placed = placedRangeOf(dateRangePlugin, LOWER_EARLIER_ANCHOR, HIGHER_LATER_ANCHOR);
  setRangeSettings(placed, { [EXTEND_TOP_SWITCH]: true });
  expect(catchesPoint(placed, ABOVE_ANCHORS_POINT)).toBe(true);
});

test('a price range with its band hidden misses a pane point between its price borders', () => {
  const placed = placedRangeOf(priceRangePlugin, LOWER_EARLIER_ANCHOR, HIGHER_LATER_ANCHOR);
  setRangeSettings(placed, HIDDEN_BAND);
  expect(catchesPoint(placed, INSIDE_BAND_POINT)).toBe(false);
});

test('a date and price range catches a pane point on each of its arrows', () => {
  const placed = placedRangeOf(dateAndPriceRangePlugin, LOWER_EARLIER_ANCHOR, HIGHER_LATER_ANCHOR);
  setRangeSettings(placed, HIDDEN_BAND);
  expect(catchesPoint(placed, ON_VERTICAL_ARROW_POINT)).toBe(true);
  expect(catchesPoint(placed, ON_HORIZONTAL_ARROW_POINT)).toBe(true);
});

test('a rising range writes its card above its second anchor', () => {
  const card = soleCardOf(placedRangeOf(priceRangePlugin, LOWER_EARLIER_ANCHOR, HIGHER_LATER_ANCHOR));
  expect(card.top + card.height).toBeLessThan(HIGHER_LATER_ANCHOR.y);
});

test('a falling range writes its card below its second anchor', () => {
  const card = soleCardOf(placedRangeOf(priceRangePlugin, HIGHER_LATER_ANCHOR, LOWER_EARLIER_ANCHOR));
  expect(card.top).toBeGreaterThan(LOWER_EARLIER_ANCHOR.y);
});

test('a card stays inside the pane wherever its range sits', () => {
  const intoTheCorner = soleCardOf(placedRangeOf(priceRangePlugin, BOTTOM_EDGE_EARLIER_ANCHOR, TOP_EDGE_LATER_ANCHOR));
  const againstTheBottom = soleCardOf(placedRangeOf(priceRangePlugin, HIGHER_LATER_ANCHOR, BOTTOM_EDGE_LATER_ANCHOR));
  for (const card of [intoTheCorner, againstTheBottom]) {
    expect(card.left).toBeGreaterThanOrEqual(0);
    expect(card.top).toBeGreaterThanOrEqual(0);
    expect(card.left + card.width).toBeLessThanOrEqual(PANE_WIDTH_PX);
    expect(card.top + card.height).toBeLessThanOrEqual(PANE_HEIGHT_PX);
  }
});
