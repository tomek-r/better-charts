import { expect, test } from '@playwright/test';
import type { ChartTool } from '../src/features/chart/engine/tools/toolContract';
import { TEXT_COLOR_INPUT_ID, TEXT_INPUT_ID } from '../src/features/tools/lines/lineSettings';
import {
  SIGNPOST_POSITION_LIMIT,
  signpostHeightOf,
  signpostPositionAt,
  type SignpostBar,
  type SignpostFrame,
} from '../src/features/tools/notes/signpostGeometry';
import { signpostPlugin } from '../src/features/tools/notes/signpostPlugin';
import { palette } from '../src/shared/theme/palette';
import { MS_PER_SECOND, SECONDS_PER_MINUTE } from '../src/shared/time/units';
import { createPreviewToolHost } from './helpers/fakeToolHost';
import { withMeasuringDocument } from './helpers/measuringDocument';
import {
  clickPane,
  drawingsOf,
  exportedRecordOf,
  inputIdsOf,
  inputRowOf,
  soleDrawingId,
  type ExportedRecord,
  type PaneSpot,
} from './helpers/onePointTool';

/**
 * The Signpost tool: the height the outer edge of its label stands at above and below the bar under its
 * time, on an inverted price scale and where no bar lies there, the time and the height one press and one
 * body drag set, the label that hangs from that edge toward its bar, kept inside the pane's top and its
 * bottom and clear of the foot of its pole, and the pole a press selects while one beside it misses.
 */

/** The height of the preview pane, in pane CSS px, on the scale that puts a price 400 px less itself down. */
const PANE_HEIGHT = 400;

/** The width of the preview pane, in pane CSS px. */
const PANE_WIDTH = 600;

/** The high and the low of every bar the cases read, on the price scale of the preview host. */
const BAR_HIGH = 120;
const BAR_LOW = 100;

/** The pane y the high of a bar and its low stand at, and the pane y the middle of the pane stands at. */
const BAR_HIGH_Y = PANE_HEIGHT - BAR_HIGH;
const BAR_LOW_Y = PANE_HEIGHT - BAR_LOW;
const PANE_MIDDLE_Y = PANE_HEIGHT / 2;

/** The pane y the outer edge of a label stands at for half the room its side of the bar has to the pane. */
const ABOVE_HALF_EDGE_Y = BAR_HIGH_Y / 2;
const BELOW_HALF_EDGE_Y = BAR_LOW_Y + (PANE_HEIGHT - BAR_LOW_Y) / 2;

/** The position a signpost starts at, in per cent of the room its side of the bar has to the pane's edge. */
const DEFAULT_POSITION = 50;

/** The positions a spot on the pane names and back, from the top of the position row to its floor. */
const POSITIONS = [SIGNPOST_POSITION_LIMIT, DEFAULT_POSITION, 0, -DEFAULT_POSITION, -SIGNPOST_POSITION_LIMIT];

/** The input id of the row that sets the height a signpost's label stands at. */
const POSITION_INPUT_ID = 'position';

/** The rows the Inputs of a signpost declare: its text row, the four rows of its look and its position row. */
const SIGNPOST_INPUT_ROW_COUNT = 6;

/** The width a signpost's label wraps its text at, its box as wide as its longest line, in pane CSS px. */
const SIGNPOST_MAX_WIDTH = 134;

/** The time the first bar of the preview host stands at, in seconds, and how long and how wide a bar spans. */
const FIRST_BAR_SECONDS = 1020;
const BAR_SECONDS = SECONDS_PER_MINUTE;
const BAR_WIDTH_PX = 20;

/** The bar slots the pane holds, a bar of the host's series in each, from the left edge across the pane. */
const SLOT_COUNT = PANE_WIDTH / BAR_WIDTH_PX;

/** The bar slots a signpost is placed at and its label body is then dragged to. */
const PLACE_SLOT = 10;
const DRAG_SLOT = 20;

/** The pane spots a signpost is placed at and its label body is dragged to, half the room of their side. */
const PLACE_PRESS: PaneSpot = [PLACE_SLOT * BAR_WIDTH_PX, ABOVE_HALF_EDGE_Y];
const DRAG_SPOT: PaneSpot = [DRAG_SLOT * BAR_WIDTH_PX, BELOW_HALF_EDGE_Y];

/** The pane spot on the pole of a placed signpost, half way from its bar's high to its label's outer edge. */
const POLE_SPOT: PaneSpot = [PLACE_PRESS[0], (BAR_HIGH_Y + ABOVE_HALF_EDGE_Y) / 2];

/** How far either side of a signpost's pole or its time a press lands, in pane CSS px. */
const BESIDE_PX = 5;

/** How far inside the pane's top and its bottom a signpost keeps its label's outer edge, in pane CSS px. */
const PANE_INSET_PX = 2;

/** The pixel step a press of these cases lands from a pane edge or from the foot of a pole, in pane CSS px. */
const EDGE_STEP_PX = 1;

/** How far off the bar's price the pole's foot stands, toward the label, in pane CSS px. */
const POLE_FOOT_OFFSET_PX = 3;

/** The pane y the foot of the pole of a label at a position of zero above the bar's high stands at. */
const ZERO_FOOT_Y = BAR_HIGH_Y - POLE_FOOT_OFFSET_PX;

/** The pane spots a press names the top of the position row at, and its floor, both a pixel inside the pane. */
const TOP_EDGE_PRESS: PaneSpot = [PLACE_PRESS[0], PANE_INSET_PX - EDGE_STEP_PX];
const BOTTOM_EDGE_PRESS: PaneSpot = [PLACE_PRESS[0], PANE_HEIGHT - PANE_INSET_PX + EDGE_STEP_PX];

/** The pane y the outer edge of a label at the bottom of the position row stands at, and of one at the top. */
const BOTTOM_INSET_Y = PANE_HEIGHT - PANE_INSET_PX;
const TOP_INSET_Y = PANE_INSET_PX;

/** The pane spot a press names a position of zero at: on the price of the bar's high, above it. */
const ZERO_PRESS: PaneSpot = [PLACE_PRESS[0], BAR_HIGH_Y];

/** The pane spot a signpost is pressed at as near the pane's left edge as a label stays to its top. */
const EDGE_PRESS: PaneSpot = [PANE_INSET_PX, ABOVE_HALF_EDGE_Y];

/** How far off the pane a spot stands in the case that reaches the limit of the position row. */
const OFF_PANE_PX = 10;

/** The pane y the price scale of the preview host puts a price at. */
function previewPriceToY(price: number): number {
  return PANE_HEIGHT - price;
}

/** The price the price scale of the preview host reads at a pane y. */
function previewYToPrice(y: number): number {
  return PANE_HEIGHT - y;
}

/** A price scale run inverted: a higher price stands lower down the pane. */
function invertedPriceToY(price: number): number {
  return price;
}

/** A frame over the preview pane, reading the bar and the price scale the case gives it. */
function frameOf(bar: SignpostBar | null, priceToY: (price: number) => number): SignpostFrame {
  return { bar, paneHeight: PANE_HEIGHT, priceToY };
}

/** The frame of a signpost standing on a bar that carries the high and the low the cases read. */
function barFrame(): SignpostFrame {
  return frameOf({ high: BAR_HIGH, low: BAR_LOW }, previewPriceToY);
}

/** The preview host, whose viewport is the pane the cases press on. */
type PreviewHost = ReturnType<typeof createPreviewToolHost>;

/** One bar of the series the preview host answers with. */
type PreviewBar = PreviewHost['barSeries']['bars'][number];

/** A Signpost placed on the pane: the tool that holds it and the id of the drawing it made. */
interface PlacedSignpost {
  readonly tool: ChartTool;
  readonly drawingId: string;
}

/**
 * The preview host with a bar in every slot across the pane, a minute apart from the first bar's time on,
 * each carrying the high and the low a signpost's pole stands on.
 */
function signpostHost() {
  const host = createPreviewToolHost();
  const [shape] = host.barSeries.bars;
  if (shape === undefined) {
    throw new Error('the preview host answers with no bar to shape the slots from');
  }
  const bars: PreviewBar[] = Array.from({ length: SLOT_COUNT }, (_, slot) => ({
    ...shape,
    time: FIRST_BAR_SECONDS + slot * BAR_SECONDS,
    high: BAR_HIGH,
    low: BAR_LOW,
  }));
  return { ...host, barSeries: { ...host.barSeries, bars } };
}

/** The Signpost tool on a host whose bars carry a high and a low, before any press. */
function signpostTool(): ChartTool {
  return new signpostPlugin.toolClass(signpostHost());
}

/** A Signpost placed with one press on the pane spot the case names, with the drawing it made. */
function placedSignpost(press: PaneSpot): PlacedSignpost {
  const tool = signpostTool();
  clickPane(tool, press);
  return { tool, drawingId: soleDrawingId(tool) };
}

/** Whether a press at (x, y) selects the one signpost a placed tool holds. */
function hitsPlaced(placed: PlacedSignpost, x: number, y: number): boolean {
  return drawingsOf(placed.tool).hits(placed.drawingId, x, y);
}

/** The time the bar the preview host draws at a pane x stands at, in ms. */
function timeAtX(x: number): number {
  return (FIRST_BAR_SECONDS + (x / BAR_WIDTH_PX) * BAR_SECONDS) * MS_PER_SECOND;
}

/** The time the one point a signpost record holds stands at, in ms, where the record names one. */
function anchorTimeOf(record: ExportedRecord): number | null | undefined {
  const [point] = record.points;
  return point?.timeMs;
}

test('a signpost label stands half its room above the high of its bar at the position of 50', () => {
  const height = signpostHeightOf(barFrame(), DEFAULT_POSITION);
  expect(height.standingY).toBe(BAR_HIGH_Y);
  expect(height.direction).toBe(-1);
  expect(height.outerEdgeY).toBe(ABOVE_HALF_EDGE_Y);
});

test('a signpost label below its bar stands half the room of its low at a position under zero', () => {
  const height = signpostHeightOf(barFrame(), -DEFAULT_POSITION);
  expect(height.standingY).toBe(BAR_LOW_Y);
  expect(height.direction).toBe(1);
  expect(height.outerEdgeY).toBe(BELOW_HALF_EDGE_Y);
});

test('a signpost label at a position of zero stands on the price of its bar', () => {
  expect(signpostHeightOf(barFrame(), 0)).toMatchObject({ standingY: BAR_HIGH_Y, outerEdgeY: BAR_HIGH_Y });
});

test('an inverted price scale turns a signpost label onto the other side of its bar', () => {
  const frame = frameOf({ high: BAR_HIGH, low: BAR_LOW }, invertedPriceToY);
  const above = signpostHeightOf(frame, DEFAULT_POSITION);
  expect(above.standingY).toBe(BAR_HIGH);
  expect(above.direction).toBe(1);
  expect(above.outerEdgeY).toBe(BAR_HIGH + (PANE_HEIGHT - BAR_HIGH) / 2);
  // Below the bar's low the room runs up to the top of the pane, which is the low's own pane y.
  const below = signpostHeightOf(frame, -DEFAULT_POSITION);
  expect(below.standingY).toBe(BAR_LOW);
  expect(below.direction).toBe(-1);
  expect(below.outerEdgeY).toBe(BAR_LOW / 2);
});

test('a signpost with no bar stands on the middle of the pane and takes its room from there', () => {
  const frame = frameOf(null, previewPriceToY);
  const above = signpostHeightOf(frame, DEFAULT_POSITION);
  expect(above).toMatchObject({ standingY: PANE_MIDDLE_Y, direction: -1, outerEdgeY: PANE_MIDDLE_Y / 2 });
  const below = signpostHeightOf(frame, -DEFAULT_POSITION);
  expect(below).toMatchObject({ standingY: PANE_MIDDLE_Y, direction: 1 });
  expect(below.outerEdgeY).toBe(PANE_MIDDLE_Y + PANE_MIDDLE_Y / 2);
});

test('a spot on the outer edge of a label names back the position that edge stands at', () => {
  for (const frame of [barFrame(), frameOf(null, previewPriceToY)]) {
    for (const position of POSITIONS) {
      const { outerEdgeY } = signpostHeightOf(frame, position);
      expect(signpostPositionAt(frame, { y: outerEdgeY, price: previewYToPrice(outerEdgeY) })).toBe(position);
    }
  }
});

test('a spot further off its bar than its side has room keeps the position row at its limit', () => {
  const frame = barFrame();
  expect(signpostPositionAt(frame, { y: -OFF_PANE_PX, price: BAR_HIGH })).toBe(SIGNPOST_POSITION_LIMIT);
  const below = signpostPositionAt(frame, { y: PANE_HEIGHT + OFF_PANE_PX, price: BAR_LOW });
  expect(below).toBe(-SIGNPOST_POSITION_LIMIT);
});

test('a spot on the low of a bar with no distance names zero, never minus zero', () => {
  const position = signpostPositionAt(barFrame(), { y: BAR_LOW_Y, price: BAR_LOW });
  expect(Object.is(position, 0)).toBe(true);
});

test('a Signpost offers the text row, the four look rows and its position row, 50% above the bar', () => {
  const inputIds = inputIdsOf(signpostPlugin);
  expect(inputIds).toHaveLength(SIGNPOST_INPUT_ROW_COUNT);
  expect(inputIds[0]).toBe(TEXT_INPUT_ID);
  expect(inputIds[inputIds.length - 1]).toBe(POSITION_INPUT_ID);
  expect(inputRowOf(signpostPlugin, TEXT_COLOR_INPUT_ID)).toMatchObject({ defaultValue: palette.text });
  expect(inputRowOf(signpostPlugin, POSITION_INPUT_ID)).toMatchObject({
    defaultValue: DEFAULT_POSITION,
    minValue: -SIGNPOST_POSITION_LIMIT,
    maxValue: SIGNPOST_POSITION_LIMIT,
    step: 1,
  });
});

test('a press places a signpost at the time and the height the pointer stands on', () => {
  withMeasuringDocument(() => {
    const { tool } = placedSignpost(PLACE_PRESS);
    const record = exportedRecordOf(tool);
    expect(anchorTimeOf(record)).toBe(timeAtX(PLACE_PRESS[0]));
    expect(record.settings[POSITION_INPUT_ID]).toBe(DEFAULT_POSITION);
  });
});

test('dragging the body of a signpost moves its time and its height together', () => {
  withMeasuringDocument(() => {
    const { tool, drawingId } = placedSignpost(PLACE_PRESS);
    drawingsOf(tool).select(drawingId);
    expect(tool.pointerDown?.(PLACE_PRESS[0], PLACE_PRESS[1], 'editExistingDrawing')).toBe(true);
    tool.pointerMove?.(DRAG_SPOT[0], DRAG_SPOT[1]);
    tool.pointerUp?.('released');
    const record = exportedRecordOf(tool);
    expect(anchorTimeOf(record)).toBe(timeAtX(DRAG_SPOT[0]));
    expect(record.settings[POSITION_INPUT_ID]).toBe(-DEFAULT_POSITION);
  });
});

test('a press on the pole of a signpost selects it, and one 5 px beside misses', () => {
  withMeasuringDocument(() => {
    const placed = placedSignpost(PLACE_PRESS);
    const [poleX, poleY] = POLE_SPOT;
    expect(hitsPlaced(placed, poleX, poleY)).toBe(true);
    expect(hitsPlaced(placed, poleX + BESIDE_PX, poleY)).toBe(false);
  });
});

test('a signpost label stands centred on its time and leaves the pane with its bar', () => {
  withMeasuringDocument(() => {
    const placed = placedSignpost(EDGE_PRESS);
    const labelY = EDGE_PRESS[1];
    // The label's middle stands on its time, near the pane's left edge, so the label reaches past it.
    expect(hitsPlaced(placed, EDGE_PRESS[0] - BESIDE_PX, labelY)).toBe(true);
    expect(hitsPlaced(placed, EDGE_PRESS[0] + BESIDE_PX, labelY)).toBe(true);
  });
});

test('a signpost label at a position of zero hangs pushed out from the foot of its pole', () => {
  withMeasuringDocument(() => {
    const placed = placedSignpost(ZERO_PRESS);
    expect(exportedRecordOf(placed.tool).settings[POSITION_INPUT_ID]).toBe(0);
    const besidePoleX = ZERO_PRESS[0] + BESIDE_PX;
    expect(hitsPlaced(placed, besidePoleX, ZERO_FOOT_Y - EDGE_STEP_PX)).toBe(true);
    expect(hitsPlaced(placed, besidePoleX, ZERO_FOOT_Y + EDGE_STEP_PX)).toBe(false);
  });
});

test('a signpost label at either end of the position row keeps its whole box inside the pane', () => {
  withMeasuringDocument(() => {
    const top = placedSignpost(TOP_EDGE_PRESS);
    expect(exportedRecordOf(top.tool).settings[POSITION_INPUT_ID]).toBe(SIGNPOST_POSITION_LIMIT);
    expect(hitsPlaced(top, TOP_EDGE_PRESS[0], TOP_INSET_Y + EDGE_STEP_PX)).toBe(true);
    expect(hitsPlaced(top, TOP_EDGE_PRESS[0], TOP_INSET_Y - EDGE_STEP_PX)).toBe(false);
    const bottom = placedSignpost(BOTTOM_EDGE_PRESS);
    expect(hitsPlaced(bottom, BOTTOM_EDGE_PRESS[0], BOTTOM_INSET_Y - EDGE_STEP_PX)).toBe(true);
    expect(hitsPlaced(bottom, BOTTOM_EDGE_PRESS[0], BOTTOM_INSET_Y + EDGE_STEP_PX)).toBe(false);
  });
});

test('a signpost label of a short text is as wide as its longest line, narrower than its max width', () => {
  withMeasuringDocument(() => {
    const placed = placedSignpost(PLACE_PRESS);
    const labelY = PLACE_PRESS[1] + EDGE_STEP_PX;
    expect(hitsPlaced(placed, PLACE_PRESS[0], labelY)).toBe(true);
    expect(hitsPlaced(placed, PLACE_PRESS[0] + SIGNPOST_MAX_WIDTH / 2, labelY)).toBe(false);
  });
});
