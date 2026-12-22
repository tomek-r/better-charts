import { expect, test } from '@playwright/test';
import type { ChartDrawingPointRule } from '../src/features/chart/engine/drawings/toolDrawings';
import type {
  ChartDrawingPaintTarget,
  ChartDrawTarget,
  ChartToolHost,
} from '../src/features/chart/engine/tools/toolContract';
import type { SettingsFormSchema } from '../src/features/chart/settingsForm/settingsTabModel';
import {
  buildSettingsTabs,
  COORDINATES_TAB_ID,
  VISIBILITY_TAB_ID,
} from '../src/features/chart/settingsForm/settingsTabModel';
import { anchorFromPointer, type GeometricAnchor } from '../src/features/tools/geometry/anchorPoint';
import {
  PointDrawingTool,
  type GeometricDrawingContext,
  type GeometricToolSpec,
  type PlacementPress,
  type PlacementStep,
} from '../src/features/tools/geometry/pointDrawingTool';
import type { BodyDragStartSeam, PlacementStartSeam } from './helpers/drawingToolSeams';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/** A point in pane CSS px. */
interface PanePoint {
  readonly x: number;
  readonly y: number;
}

const FIRST_POINT: PanePoint = { x: 20, y: 100 };
const SECOND_POINT: PanePoint = { x: 40, y: 200 };
/** Price 50, below what the test's placement rule accepts. */
const IGNORED_POINT: PanePoint = { x: 20, y: 350 };
const DRAG_START: PanePoint = { x: 40, y: 100 };
const DRAG_END: PanePoint = { x: 60, y: 120 };

const MIN_ACCEPTED_PRICE = 100;
const MIN_DRAWING_ANCHORS = 1;
const MAX_DRAWING_ANCHORS = 4;
const DRAWING_ANCHOR_COUNT = 2;

type SeamSpecOverrides = Partial<Pick<GeometricToolSpec, 'pointCount' | 'placementPress' | 'moveBody' | 'paint'>>;

function seamSpec(overrides: SeamSpecOverrides): GeometricToolSpec {
  return {
    toolId: 'seam-test',
    pointCount: DRAWING_ANCHOR_COUNT,
    anchorKind: 'timePrice',
    rules: {
      inputs: [],
      points: { min: MIN_DRAWING_ANCHORS, max: MAX_DRAWING_ANCHORS, anchor: 'timePrice' },
    },
    paint: () => undefined,
    hitTest: () => false,
    ...overrides,
  };
}

function anchorAt(host: ChartToolHost, point: PanePoint): GeometricAnchor {
  const anchor = anchorFromPointer(host, point.x, point.y, 'timePrice');
  if (anchor === null) {
    throw new Error('the preview host maps every pane point');
  }
  return anchor;
}

function pressAndRelease(tool: PointDrawingTool, point: PanePoint): void {
  (tool as unknown as PlacementStartSeam).beginPlacement(point.x, point.y);
  tool.pointerUp('released');
}

function onlyEntryOf(tool: PointDrawingTool) {
  const entry = tool.drawings.entries()[0];
  if (entry === undefined) {
    throw new Error('the tool placed no drawing');
  }
  return entry;
}

function startBodyDrag(tool: PointDrawingTool, entry: unknown, point: PanePoint): void {
  const started = (tool as unknown as BodyDragStartSeam).startDrag(entry, null, point.x, point.y);
  expect(started).toBe(true);
}

function paneDrawTarget(): ChartDrawTarget {
  return {
    layer: { depth: 'belowTradingOverlays', surface: 'pane' },
  } as unknown as ChartDrawTarget;
}

function keepFirstAnchor(
  startAnchors: readonly GeometricAnchor[],
  translatedAnchors: readonly GeometricAnchor[],
): GeometricAnchor[] {
  const [firstStart] = startAnchors;
  if (firstStart === undefined) {
    return [...translatedAnchors];
  }
  const [, ...otherTranslated] = translatedAnchors;
  return [firstStart, ...otherTranslated];
}

function settingsWithPoints(points: Partial<ChartDrawingPointRule>): SettingsFormSchema {
  return {
    points: { min: MIN_DRAWING_ANCHORS, max: MAX_DRAWING_ANCHORS, anchor: 'timePrice', ...points },
  } as unknown as SettingsFormSchema;
}

function tabIdsOf(settings: SettingsFormSchema): string[] {
  return buildSettingsTabs(settings).map((tab) => tab.id);
}

test('a placement press rule ignores, places and then finishes', () => {
  const host = createPreviewToolHost();
  const presses: PlacementPress[] = [];
  const tool = new PointDrawingTool(
    host,
    seamSpec({
      pointCount: MAX_DRAWING_ANCHORS,
      placementPress: (_host: ChartToolHost, press: PlacementPress): PlacementStep => {
        presses.push(press);
        if (!('price' in press.anchor) || press.anchor.price < MIN_ACCEPTED_PRICE) {
          return { kind: 'ignored' };
        }
        const anchors = [...press.anchors, press.anchor];
        return anchors.length >= DRAWING_ANCHOR_COUNT ? { kind: 'finished', anchors } : { kind: 'placing', anchors };
      },
    }),
  );

  pressAndRelease(tool, IGNORED_POINT);
  expect(tool.hasGesture()).toBe(false);
  expect(tool.drawings.entries()).toHaveLength(0);

  pressAndRelease(tool, FIRST_POINT);
  expect(tool.hasGesture()).toBe(true);
  expect(tool.drawings.entries()).toHaveLength(0);

  pressAndRelease(tool, SECOND_POINT);
  expect(tool.hasGesture()).toBe(false);
  expect(presses).toHaveLength(3);
  expect(presses[0]?.anchors).toEqual([]);
  expect(presses[1]?.anchors).toEqual([]);
  expect(presses[2]?.anchors).toEqual([anchorAt(host, FIRST_POINT)]);
  expect(onlyEntryOf(tool).drawing.anchors()).toEqual([anchorAt(host, FIRST_POINT), anchorAt(host, SECOND_POINT)]);
});

test('a placement preview paints the placed anchors and the pointer tip', () => {
  const host = createPreviewToolHost();
  const paintedContexts: GeometricDrawingContext[] = [];
  const tool = new PointDrawingTool(
    host,
    seamSpec({
      placementPress: (_host: ChartToolHost, press: PlacementPress): PlacementStep => ({
        kind: 'placing',
        anchors: [...press.anchors, press.anchor],
      }),
      paint: (_target: ChartDrawingPaintTarget, context: GeometricDrawingContext) => {
        paintedContexts.push(context);
      },
    }),
  );

  pressAndRelease(tool, FIRST_POINT);
  tool.pointerHover(SECOND_POINT.x, SECOND_POINT.y);
  tool.draw(paneDrawTarget());

  expect(paintedContexts).toHaveLength(1);
  expect(paintedContexts[0]?.isPreview).toBe(true);
  expect(paintedContexts[0]?.anchors).toEqual([anchorAt(host, FIRST_POINT), anchorAt(host, SECOND_POINT)]);
});

test('a body drag asks moveBody which anchors the drag leaves', () => {
  const host = createPreviewToolHost();
  let translatedAnchors: readonly GeometricAnchor[] = [];
  const tool = new PointDrawingTool(
    host,
    seamSpec({
      moveBody: (startAnchors: readonly GeometricAnchor[], translated: readonly GeometricAnchor[]) => {
        translatedAnchors = translated;
        return keepFirstAnchor(startAnchors, translated);
      },
    }),
  );

  pressAndRelease(tool, FIRST_POINT);
  pressAndRelease(tool, SECOND_POINT);
  const entry = onlyEntryOf(tool);
  const startAnchors = entry.drawing.anchors();

  startBodyDrag(tool, entry, DRAG_START);
  expect(tool.pointerMove(DRAG_END.x, DRAG_END.y)).toBe(true);

  const movedAnchors = onlyEntryOf(tool).drawing.anchors();
  expect(translatedAnchors).toHaveLength(DRAWING_ANCHOR_COUNT);
  expect(translatedAnchors[0]).not.toEqual(startAnchors[0]);
  expect(translatedAnchors[1]).not.toEqual(startAnchors[1]);
  expect(movedAnchors).toEqual([startAnchors[0], translatedAnchors[1]]);
  expect(tool.pointerUp('released')).toBe(true);
});

test('a hidden coordinates rule removes the Coordinates tab and leaving it out shows it', () => {
  const hiddenTabIds = tabIdsOf(settingsWithPoints({ coordinates: 'hidden' }));
  expect(hiddenTabIds).not.toContain(COORDINATES_TAB_ID);
  expect(hiddenTabIds).toContain(VISIBILITY_TAB_ID);

  const shownTabIds = tabIdsOf(settingsWithPoints({}));
  expect(shownTabIds).toContain(COORDINATES_TAB_ID);
});
