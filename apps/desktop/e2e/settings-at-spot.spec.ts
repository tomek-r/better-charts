import { expect, test } from '@playwright/test';
import { settingInput, type SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import type { ChartDrawTarget } from '../src/features/chart/engine/tools/toolContract';
import type { GeometricAnchor } from '../src/features/tools/geometry/anchorPoint';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import {
  anchorDragHandle,
  type GeometricDrawingContext,
  type GeometricHandle,
  type GeometricTextBlock,
  type GeometricToolSpec,
  type PointDrawingTool,
} from '../src/features/tools/geometry/pointDrawingTool';
import {
  blockToolRun,
  blockToolSpec,
  placeAnchorAt,
  pressAnchorAt,
  pressDrawingAt,
  TEXT_BLOCK_LOOK,
} from './helpers/blockTool';
import { fakePane, newPaneCalls } from './helpers/fakePane';

/**
 * The setting a drawing takes from the pointer it is placed or dragged under: a tool whose anchors hold a
 * time alone, so the height its text block stands at comes from the spot the pointer names. Pure Node, no
 * browser: the tool is built on the preview host that maps a pane point to a time and a price, and the
 * settings it paints and stores are read straight.
 */

/** The id the tool under test is registered under. */
const TOOL_ID = 'settingsAtSpotTest';
/** The settings key of the height the text block's pivot stands at, in pane CSS px. */
const HEIGHT_KEY = 'height';
/** The tool's height input: the one setting the pointer takes. */
const HEIGHT_INPUT = settingInput('int', HEIGHT_KEY, 'Height', 0, { minValue: 0 });
/** The settings key of the label no pointer touches, which keeps its default through every gesture. */
const LABEL_KEY = 'label';
/** The label every drawing starts and ends with. */
const LABEL_DEFAULT = 'Signpost';
/** The tool's label input, which no spot sets. */
const LABEL_INPUT = settingInput('string', LABEL_KEY, 'Label', LABEL_DEFAULT);
/** The anchors one drawing holds: two, so a placement stays open and paints a preview as the pointer moves. */
const ANCHOR_COUNT = 2;
/** What every anchor of the tool holds: a time alone. */
const ANCHOR_KIND = 'time' as const;
/** The pane x the text block's pivot keeps, whatever height it stands at. */
const PIVOT_X = 20;
/** The width and height of the box the text block covers, centred on its pivot. */
const BLOCK_WIDTH_PX = 40;
const BLOCK_HEIGHT_PX = 16;
/** The fraction of the editor's own width and height that stays on the pivot. */
const BLOCK_ORIGIN = { x: 0.5, y: 0.5 };
/** The text the test drawing's block holds. */
const BLOCK_TEXT = 'Signpost';
/** The first press of a placement, and the second: both clear of every handle. */
const FIRST_PRESS: PanePoint = { x: 20, y: 200 };
const SECOND_PRESS: PanePoint = { x: 40, y: 230 };
/** Where the pointer hovers the half-placed preview, which the preview's settings follow. */
const PREVIEW_POINTER: PanePoint = { x: 60, y: 180 };
/** A press inside the text block, six pixels under its pivot, so a drag grabs it off the pivot. */
const GRAB_POINT: PanePoint = { x: 20, y: 236 };
/** Where that grab travels: one bar to the right and thirty pixels down. */
const BODY_DRAG_TO: PanePoint = { x: 40, y: 266 };
/** The height the body drag leaves: the pivot it grabbed plus the travel, not the pointer's own y. */
const BODY_DRAG_HEIGHT = 260;
/** A move that keeps the pointer on one bar while it drops forty pixels. */
const SAME_BAR_DRAG_TO: PanePoint = { x: 24, y: 276 };
/** The height that move leaves: the pivot it grabbed plus the travel. */
const SAME_BAR_HEIGHT = 270;
/** The anchor handle every selected test drawing shows, and where a drag through it goes. */
const HANDLE_POINT: PanePoint = { x: 60, y: 100 };
const ANCHOR_HANDLE: GeometricHandle = anchorDragHandle('anchor', 0, HANDLE_POINT, 'circle');
const HANDLE_DRAG_TO: PanePoint = { x: 60, y: 150 };
/** The times the three bars the gestures reach hold, in bar order. */
const FIRST_PRESS_TIME_MS = 1_080_000;
const SECOND_PRESS_TIME_MS = 1_140_000;
const HANDLED_TIME_MS = 1_200_000;

/** The settings of a drawing standing at that height: the height itself, and the label at its default. */
function settingsFor(height: number): SettingValues {
  return { [HEIGHT_KEY]: height, [LABEL_KEY]: LABEL_DEFAULT };
}

/** The settings no gesture has retuned: the tool's own defaults. */
function defaultSettings(): SettingValues {
  return settingsFor(HEIGHT_INPUT.defaultValue);
}

/** What a spot asks of the tool: the height the text block's pivot stands at there, in whole pixels. */
function heightAtSpot(spot: PanePoint): SettingValues {
  return { [HEIGHT_KEY]: Math.round(spot.y) };
}

/** The height a drawing's settings hold, in pane CSS px. */
function heightIn(settings: SettingValues): number {
  const height = settings[HEIGHT_KEY];
  return typeof height === 'number' ? height : HEIGHT_INPUT.defaultValue;
}

/** The text block every test drawing paints: a box centred on a pivot that stands at the drawing's height. */
function blockOf(context: GeometricDrawingContext): GeometricTextBlock {
  const pivotY = heightIn(context.settings);
  return {
    box: {
      x: PIVOT_X - BLOCK_WIDTH_PX / 2,
      y: pivotY - BLOCK_HEIGHT_PX / 2,
      width: BLOCK_WIDTH_PX,
      height: BLOCK_HEIGHT_PX,
    },
    pivot: { x: PIVOT_X, y: pivotY },
    origin: BLOCK_ORIGIN,
    look: TEXT_BLOCK_LOOK,
    text: BLOCK_TEXT,
  };
}

/** The spec under test: the height the pointer sets, the label it never touches, and, when asked, the hook. */
function spotSpec(previews: SettingValues[], settingsAtSpot?: GeometricToolSpec['settingsAtSpot']): GeometricToolSpec {
  return blockToolSpec({
    toolId: TOOL_ID,
    anchorCount: ANCHOR_COUNT,
    anchorKind: ANCHOR_KIND,
    inputs: [HEIGHT_INPUT, LABEL_INPUT],
    paint: (_target, context) => {
      if (context.isPreview) {
        previews.push(context.settings);
      }
    },
    textBlockOf: blockOf,
    handlesFor: () => [ANCHOR_HANDLE],
    ...(settingsAtSpot === undefined ? {} : { settingsAtSpot }),
  });
}

/** One test tool with everything it reported: what its previews painted and the edits it told the app of. */
interface SpotToolRun {
  readonly tool: PointDrawingTool;
  /** The settings of every placement preview painted, in paint order. */
  readonly previews: readonly SettingValues[];
  changeCount(): number;
}

/** A test tool on the preview host, with the settings of every placement preview it painted. */
function spotToolRun(settingsAtSpot?: GeometricToolSpec['settingsAtSpot']): SpotToolRun {
  const previews: SettingValues[] = [];
  const { tool, changeCount } = blockToolRun(spotSpec(previews, settingsAtSpot));
  return { tool, previews, changeCount };
}

/** One drawing placed by both of its presses and left selected, ready for an edit gesture. */
function placedRun(settingsAtSpot?: GeometricToolSpec['settingsAtSpot']): SpotToolRun {
  const run = spotToolRun(settingsAtSpot);
  placeAnchorAt(run.tool, FIRST_PRESS);
  placeAnchorAt(run.tool, SECOND_PRESS);
  return run;
}

/** A press on the selected drawing and a move across it, which is how one drag begins. */
function dragFrom(tool: PointDrawingTool, from: PanePoint, to: PanePoint): void {
  pressDrawingAt(tool, from);
  expect(tool.pointerMove(to.x, to.y)).toBe(true);
}

/** One whole edit gesture: a drag across the drawing, then the release that commits it. */
function dragAndRelease(tool: PointDrawingTool, from: PanePoint, to: PanePoint): void {
  dragFrom(tool, from, to);
  tool.pointerUp('released');
}

/** Paints one placement preview on the pane of the preview host. */
function paintPreview(tool: PointDrawingTool): void {
  tool.draw({
    context: fakePane(newPaneCalls()),
    layer: { surface: 'pane', depth: 'belowTradingOverlays' },
    isDark: false,
    pixelRatio: 1,
  } as unknown as ChartDrawTarget);
}

/** A placement left open, its preview painted under the press and once the pointer has moved across it. */
function hoverPreview(tool: PointDrawingTool): void {
  pressAnchorAt(tool, FIRST_PRESS);
  paintPreview(tool);
  tool.pointerUp('released');
  tool.pointerHover(PREVIEW_POINTER.x, PREVIEW_POINTER.y);
  paintPreview(tool);
}

/** The one drawing the tool holds: the anchors it holds and the settings it is shown with. */
function soleDrawing(tool: PointDrawingTool): {
  readonly anchors: readonly GeometricAnchor[];
  readonly settings: SettingValues;
} {
  const [entry] = tool.drawings.entries();
  if (entry === undefined) {
    throw new Error('The tool placed no drawing.');
  }
  return { anchors: entry.drawing.anchors(), settings: entry.settings };
}

/** Checks the drawing a released drag leaves: the dragged anchor a bar past the untouched second press. */
function expectDraggedDrawing(tool: PointDrawingTool, settings: SettingValues): void {
  expect(soleDrawing(tool)).toEqual({
    anchors: [{ timeMs: SECOND_PRESS_TIME_MS }, { timeMs: HANDLED_TIME_MS }],
    settings,
  });
}

test('a placed drawing takes the settings its spec puts at the spot of its last press', () => {
  const run = placedRun(heightAtSpot);

  // Both presses place an anchor, and the height is the one the second press stood at.
  expect(soleDrawing(run.tool)).toEqual({
    anchors: [{ timeMs: FIRST_PRESS_TIME_MS }, { timeMs: SECOND_PRESS_TIME_MS }],
    settings: settingsFor(SECOND_PRESS.y),
  });
});

test('the preview paints with the settings of the pointer spot, merged into the tool defaults', () => {
  const run = spotToolRun(heightAtSpot);
  hoverPreview(run.tool);

  expect(run.previews).toEqual([settingsFor(FIRST_PRESS.y), settingsFor(PREVIEW_POINTER.y)]);
});

test('a body drag grabbed off the pivot sets the height at the pivot it grabbed plus the travel', () => {
  const run = placedRun(heightAtSpot);
  dragAndRelease(run.tool, GRAB_POINT, BODY_DRAG_TO);

  // The pointer ends at y 266, and the height is the pivot the grab found travelled by the same 30 px.
  expectDraggedDrawing(run.tool, settingsFor(BODY_DRAG_HEIGHT));
  expect(run.changeCount()).toBe(1);
});

test('a drag that moves no anchor still sets the height and reports the change once', () => {
  const run = placedRun(heightAtSpot);
  dragAndRelease(run.tool, GRAB_POINT, SAME_BAR_DRAG_TO);

  expect(soleDrawing(run.tool)).toEqual({
    anchors: [{ timeMs: FIRST_PRESS_TIME_MS }, { timeMs: SECOND_PRESS_TIME_MS }],
    settings: settingsFor(SAME_BAR_HEIGHT),
  });
  expect(run.changeCount()).toBe(1);
});

test('a handle drag sets the height at the pointer beside the anchor the handle drives', () => {
  const run = placedRun(heightAtSpot);
  dragAndRelease(run.tool, HANDLE_POINT, HANDLE_DRAG_TO);

  expect(soleDrawing(run.tool)).toEqual({
    anchors: [{ timeMs: HANDLED_TIME_MS }, { timeMs: SECOND_PRESS_TIME_MS }],
    settings: settingsFor(HANDLE_DRAG_TO.y),
  });
  expect(run.changeCount()).toBe(1);
});

test('a cancelled drag puts the anchors and the settings back and reports nothing', () => {
  const run = placedRun(heightAtSpot);
  const start = soleDrawing(run.tool);
  dragFrom(run.tool, GRAB_POINT, BODY_DRAG_TO);
  expect(soleDrawing(run.tool).settings).toEqual(settingsFor(BODY_DRAG_HEIGHT));
  run.tool.pointerUp('cancelled');

  expect(soleDrawing(run.tool)).toEqual(start);
  expect(run.changeCount()).toBe(0);
});

test('a spec without the hook paints the defaults and lets the pointer set no setting', () => {
  const run = spotToolRun();
  hoverPreview(run.tool);
  expect(run.previews).toEqual([defaultSettings(), defaultSettings()]);

  placeAnchorAt(run.tool, SECOND_PRESS);
  expect(soleDrawing(run.tool).settings).toEqual(defaultSettings());

  dragAndRelease(run.tool, FIRST_PRESS, BODY_DRAG_TO);
  expectDraggedDrawing(run.tool, defaultSettings());
});
