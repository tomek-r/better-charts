import { expect, test } from '@playwright/test';
import type { ChartDrawingPoint } from '../src/features/chart/engine/drawings/drawingRecord';
import type { SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type {
  ChartDrawingPaintTarget,
  ChartTool,
  ChartToolHost,
} from '../src/features/chart/engine/tools/toolContract';
import { anchorFromPointer, fromDrawingPoint, type GeometricAnchor } from '../src/features/tools/geometry/anchorPoint';
import { arcWedgeOf, arcWedgePath } from '../src/features/tools/geometry/arcWedge';
import type { PanePoint } from '../src/features/tools/geometry/lineGeometry';
import { readFillStyle, readLineStyle } from '../src/features/tools/geometry/lineSettingsSchemas';
import type { GeometricDrawingContext, GeometricHandle } from '../src/features/tools/geometry/pointDrawingTool';
import { paintSector, sectorHandles, sectorPlugin } from '../src/features/tools/forecast/sectorPlugin';
import { MS_PER_SECOND } from '../src/shared/time/units';
import { createPreviewToolHost, expectEachPluginBuildsItsTool, oneMinuteBars } from './helpers/fakeToolHost';
import {
  PANE_HEIGHT_PX,
  SLOT_WIDTH_PX,
  paneHostAxesOf,
  recordingCanvas,
  type PaneBar,
  type PanePriceAxis,
  type PaneSeries,
  type RecordedPaint,
} from './helpers/positionPane';

/**
 * The sector tool: the angles its two edges span either way round, the place of its three handles, the
 * presses that select its slice, the defaults a record resolves, its gradient fill and the drag of each
 * handle. Pure Node, no browser: every check drives the tool, its pure geometry or its paint.
 */

/** The angle one degree spans in radians: the checks below write their angles in degrees. */
const DEGREE_RADIANS = Math.PI / 180;

/** The three anchors of the sector every check places: a level first edge and an upright second one. */
const CENTRE_SLOT = 5;
const RADIUS_SLOT = 9;
const LEVEL_PRICE = 200;
const DIRECTION_PRICE = 240;

/** The bar and price a drag takes an anchor to: clear of the sector it started on. */
const DRAG_SLOT = 2;
const DRAG_PRICE = 260;

/** The colours and the width a sector stores as its record declares them, and the alpha a fifth adds. */
const OUTLINE_COLOR = '#808080';
const OUTLINE_WIDTH = 2;
const FIRST_FILL_COLOR = '#2962ff33';
const SECOND_FILL_COLOR = '#9c27b033';

/** The pane's price mapping: prices span 0 to 400, so a price sits that many pixels above its bottom edge. */
const PANE_PRICE_AXIS: PanePriceAxis = {
  priceToY: (price: number) => PANE_HEIGHT_PX - price,
  yToPrice: (y: number) => PANE_HEIGHT_PX - y,
};

/** How long the sector's first edge is in pane CSS px, which is the radius its second edge reaches too. */
const RADIUS_REACH = (RADIUS_SLOT - CENTRE_SLOT) * SLOT_WIDTH_PX;

const CENTRE_POINT: PanePoint = sectorPointOf(CENTRE_SLOT, LEVEL_PRICE);
const RADIUS_POINT: PanePoint = sectorPointOf(RADIUS_SLOT, LEVEL_PRICE);
const DIRECTION_POINT: PanePoint = sectorPointOf(CENTRE_SLOT, DIRECTION_PRICE);
const DRAG_POINT: PanePoint = sectorPointOf(DRAG_SLOT, DRAG_PRICE);

/** One gradient a sector's fill asked the canvas for: its two circles and the colours it stops at. */
interface RecordedGradient {
  readonly inner: { readonly x: number; readonly y: number; readonly radius: number };
  readonly outer: { readonly x: number; readonly y: number; readonly radius: number };
  readonly stops: Array<{ readonly offset: number; readonly color: string }>;
}

/** What one sector paint wrote: the recording canvas' own record and the gradients it was asked for. */
interface SectorPaint {
  readonly paint: RecordedPaint;
  readonly gradients: readonly RecordedGradient[];
}

/** One sector placed by three presses: the tool that holds it, the host it sits on and its anchors. */
interface PlacedSector {
  readonly tool: ChartTool;
  readonly host: ChartToolHost;
  readonly drawingId: string;
  readonly anchors: readonly GeometricAnchor[];
}

/** Where a bar slot and a price sit on the sector's pane. */
function sectorPointOf(slot: number, price: number): PanePoint {
  return { x: slot * SLOT_WIDTH_PX, y: PANE_PRICE_AXIS.priceToY(price) };
}

/** Where a pane point sits at a radius from a centre and a pane angle, the way `Math.atan2` reads it. */
function panePointAt(centre: PanePoint, radius: number, degrees: number): PanePoint {
  const radians = degrees * DEGREE_RADIANS;
  return { x: centre.x + radius * Math.cos(radians), y: centre.y + radius * Math.sin(radians) };
}

/** The bars the sector's chart draws: the fake host's one-minute bars with the flat prices anchors read. */
function sectorSeries(): PaneSeries {
  const bars: PaneBar[] = oneMinuteBars().map(({ time }) => ({
    time,
    open: 0,
    high: 0,
    low: 0,
    close: 0,
    volume: 0,
  }));
  const [first, second] = bars;
  if (first === undefined || second === undefined) {
    throw new Error('The fake host series holds fewer than two bars to map.');
  }
  return { bars, intervalSeconds: second.time - first.time, firstBarSeconds: first.time };
}

/** The instant the bar at one slot of that series prints at, in whole milliseconds. */
function barTimeMsAt(slot: number): number {
  const { firstBarSeconds, intervalSeconds } = sectorSeries();
  return (firstBarSeconds + slot * intervalSeconds) * MS_PER_SECOND;
}

/** A callback a sector never reaches for, so the checks below need not say what it would do. */
function inert(): void {
  // Nothing to record: these checks read the tool's own geometry, not the chart it sits on.
}

/** A chart host over the fake host's bars: the pane's bar and price mapping, and inert chart callbacks. */
function sectorHostOf(): ChartToolHost {
  return {
    ...paneHostAxesOf(sectorSeries(), PANE_PRICE_AXIS),
    requestRepaint: inert,
    returnToDefaultTool: inert,
    drawingShownOnTimeframe: () => true,
    notifyError: inert,
    drawingPlaced: inert,
    drawingsChanged: inert,
  } as unknown as ChartToolHost;
}

/** The drawings a sector tool holds, failing loudly while it holds none. */
function drawingsOf(tool: ChartTool): NonNullable<ChartTool['drawings']> {
  const drawings = tool.drawings;
  if (drawings === undefined) {
    throw new Error('The sector tool holds no drawings to read.');
  }
  return drawings;
}

/** The anchor a stored point holds, for a sector whose every anchor carries a time and a price. */
function storedAnchorOf(point: ChartDrawingPoint): GeometricAnchor {
  const anchor = fromDrawingPoint(point, 'timePrice');
  if (anchor === undefined) {
    throw new Error('A stored sector anchor carries no time and no price.');
  }
  return anchor;
}

/** A sector placed with one press for each of its three anchors. */
function placeSector(points: readonly PanePoint[]): PlacedSector {
  const host = sectorHostOf();
  const tool = new sectorPlugin.toolClass(host);
  for (const point of points) {
    tool.pointerDown?.(point.x, point.y, 'startNewDrawing');
    tool.pointerUp?.('released');
  }
  const drawings = drawingsOf(tool);
  const [drawingId] = drawings.drawingIds();
  const record = drawingId === undefined ? undefined : drawings.exportRecords().find((entry) => entry.id === drawingId);
  if (drawingId === undefined || record === undefined) {
    throw new Error('The three presses placed no sector to read back.');
  }
  return { tool, host, drawingId, anchors: record.points.map(storedAnchorOf) };
}

/** The settings a sector with no stored values paints from: the defaults its record declares. */
function defaultSettingsOf(): SettingValues {
  const { inputs, styles } = sectorPlugin;
  if (inputs === undefined || styles === undefined) {
    throw new Error('The sector tool declares no rules to resolve its settings from.');
  }
  return resolveSettingValues({ inputs, styles }, undefined);
}

/** The drawing context a sector paint or handle check hands the tool. */
function sectorContextOf(placed: PlacedSector, settings: SettingValues): GeometricDrawingContext {
  return {
    anchors: placed.anchors,
    drawingId: placed.drawingId,
    host: placed.host,
    settings,
    selected: true,
    hovered: false,
    isPreview: false,
  };
}

/** The radial-gradient factory a recording canvas leaves out, keeping every gradient a paint asks it for. */
function radialGradientsOf(gradients: RecordedGradient[]): CanvasRenderingContext2D['createRadialGradient'] {
  return (x0, y0, r0, x1, y1, r1) => {
    const recorded: RecordedGradient = {
      inner: { x: x0, y: y0, radius: r0 },
      outer: { x: x1, y: y1, radius: r1 },
      stops: [],
    };
    gradients.push(recorded);
    const gradient = {
      addColorStop: (offset: number, color: string) => {
        recorded.stops.push({ offset, color });
      },
    };
    return gradient as unknown as CanvasGradient;
  };
}

/** Paints one sector context into a recording canvas that also answers the gradients it was asked for. */
function paintedSectorOf(context: GeometricDrawingContext): SectorPaint {
  const paint = recordingCanvas();
  const gradients: RecordedGradient[] = [];
  Object.assign(paint.context, { createRadialGradient: radialGradientsOf(gradients) });
  paintSector({ context: paint.context } as unknown as ChartDrawingPaintTarget, context);
  return { paint, gradients };
}

/** One handle's drag to a pointer anchor, failing loudly while the sector offers no handle under that id. */
function dragOf(handles: readonly GeometricHandle[], id: string, placed: PlacedSector, target: GeometricAnchor) {
  const handle = handles.find((candidate) => candidate.id === id);
  if (handle === undefined) {
    throw new Error(`The selected sector offers no ${id} handle to drag.`);
  }
  return handle.onDrag(placed.anchors, target, placed.host.barSeries);
}

/** The anchor a pane point names on the sector's chart, failing loudly while it names none. */
function anchorAt(host: ChartToolHost, point: PanePoint): GeometricAnchor {
  const anchor = anchorFromPointer(host, point.x, point.y, 'timePrice');
  if (anchor === null) {
    throw new Error('The pane point names no sector anchor.');
  }
  return anchor;
}

test('the sector plugin builds its tool from a bare chart host', () => {
  expectEachPluginBuildsItsTool([sectorPlugin], () => createPreviewToolHost());
});

test('the slice spans the smaller angle across the 0 degree line, both ways round', () => {
  const centre: PanePoint = { x: 100, y: 200 };
  const radius = 40;
  const rising = arcWedgeOf(centre, panePointAt(centre, radius, -10), panePointAt(centre, radius, 10));
  const falling = arcWedgeOf(centre, panePointAt(centre, radius, 10), panePointAt(centre, radius, -10));
  expect(rising?.startAngle).toBeCloseTo(-10 * DEGREE_RADIANS, 9);
  expect(rising?.sweepAngle).toBeCloseTo(20 * DEGREE_RADIANS, 9);
  expect(falling?.startAngle).toBeCloseTo(10 * DEGREE_RADIANS, 9);
  expect(falling?.sweepAngle).toBeCloseTo(-20 * DEGREE_RADIANS, 9);
});

test('the slice takes the smaller of the two angles between its edges', () => {
  const centre: PanePoint = { x: 100, y: 200 };
  const radius = 40;
  const above = arcWedgeOf(centre, panePointAt(centre, radius, 0), panePointAt(centre, radius, 170));
  const below = arcWedgeOf(centre, panePointAt(centre, radius, 0), panePointAt(centre, radius, -170));
  expect(above?.sweepAngle).toBeCloseTo(170 * DEGREE_RADIANS, 9);
  expect(below?.sweepAngle).toBeCloseTo(-170 * DEGREE_RADIANS, 9);
});

test('a direction that runs the same way as the radius names no slice', () => {
  const centre: PanePoint = { x: 100, y: 200 };
  expect(arcWedgeOf(centre, panePointAt(centre, 40, 30), panePointAt(centre, 90, 30))).toBeNull();
  expect(arcWedgeOf(centre, panePointAt(centre, 40, 30), centre)).toBeNull();
});

test('a slice path runs out to its outer arc and back through its centre, or along its inner arc for a ring', () => {
  const centre: PanePoint = { x: 100, y: 200 };
  const radiusPoint = panePointAt(centre, 80, 0);
  const directionPoint = panePointAt(centre, 40, -90);
  const quarter = arcWedgeOf(centre, radiusPoint, directionPoint);
  if (quarter === null) {
    throw new Error('The quarter slice named no wedge to draw.');
  }
  const slice = arcWedgePath(quarter);
  expect(slice[0]).toEqual(radiusPoint);
  expect(slice[slice.length - 1]).toEqual(centre);
  const arcEnd = slice[slice.length - 2];
  expect(arcEnd?.x).toBeCloseTo(centre.x, 6);
  expect(arcEnd?.y).toBeCloseTo(centre.y - 80, 6);

  const ring = arcWedgeOf(centre, radiusPoint, directionPoint, 30);
  if (ring === null) {
    throw new Error('The ring slice named no wedge to draw.');
  }
  const band = arcWedgePath(ring);
  expect(band[0]).toEqual(radiusPoint);
  expect(band[band.length - 1]).toEqual(panePointAt(centre, 30, 0));
});

test('three presses commit the centre, the radius point and the direction on bar times and prices', () => {
  const placed = placeSector([CENTRE_POINT, RADIUS_POINT, DIRECTION_POINT]);
  expect(placed.anchors).toEqual([
    { timeMs: barTimeMsAt(CENTRE_SLOT), price: LEVEL_PRICE },
    { timeMs: barTimeMsAt(RADIUS_SLOT), price: LEVEL_PRICE },
    { timeMs: barTimeMsAt(CENTRE_SLOT), price: DIRECTION_PRICE },
  ]);
});

test('the third handle sits at the end of the second edge, not on the anchor that turns it', () => {
  const placed = placeSector([CENTRE_POINT, RADIUS_POINT, DIRECTION_POINT]);
  const handles = sectorHandles(sectorContextOf(placed, defaultSettingsOf()));
  expect(handles).toHaveLength(3);
  expect(handles.map((handle) => ({ id: handle.id, x: handle.x, y: handle.y }))).toEqual([
    { id: 'centre', x: CENTRE_POINT.x, y: CENTRE_POINT.y },
    { id: 'radius', x: RADIUS_POINT.x, y: RADIUS_POINT.y },
    { id: 'direction', x: CENTRE_POINT.x, y: CENTRE_POINT.y - RADIUS_REACH },
  ]);
  // The direction anchor itself sits only half as far from the centre as the edge its handle ends.
  expect(DIRECTION_POINT.y).not.toBe(CENTRE_POINT.y - RADIUS_REACH);
});

test('a press selects the slice inside it, on its arc and on either edge, and misses outside', () => {
  const placed = placeSector([CENTRE_POINT, RADIUS_POINT, DIRECTION_POINT]);
  const drawings = drawingsOf(placed.tool);
  const hits = (point: PanePoint) => drawings.hits(placed.drawingId, point.x, point.y);
  expect(hits(panePointAt(CENTRE_POINT, RADIUS_REACH / 2, -45))).toBe(true);
  expect(hits(panePointAt(CENTRE_POINT, RADIUS_REACH, -45))).toBe(true);
  expect(hits({ x: CENTRE_POINT.x + 40, y: CENTRE_POINT.y })).toBe(true);
  expect(hits({ x: CENTRE_POINT.x, y: CENTRE_POINT.y - 40 })).toBe(true);
  expect(hits(panePointAt(CENTRE_POINT, RADIUS_REACH * 2, -45))).toBe(false);
  expect(hits(panePointAt(CENTRE_POINT, RADIUS_REACH, 90))).toBe(false);
  expect(hits(panePointAt(CENTRE_POINT, RADIUS_REACH / 2, 180))).toBe(false);
});

test('a sector with no stored settings paints in the defaults its record declares', () => {
  const settings = defaultSettingsOf();
  expect(readLineStyle(settings, 'line')).toEqual({
    visible: true,
    color: OUTLINE_COLOR,
    width: OUTLINE_WIDTH,
    style: 'solid',
  });
  expect(readFillStyle(settings, 'firstColor')).toEqual({ visible: true, color: FIRST_FILL_COLOR });
  expect(readFillStyle(settings, 'secondColor')).toEqual({ visible: true, color: SECOND_FILL_COLOR });
});

test('a slice fills with the radial gradient its two colour rows name, from its centre to its arc', () => {
  const placed = placeSector([CENTRE_POINT, RADIUS_POINT, DIRECTION_POINT]);
  const { paint, gradients } = paintedSectorOf(sectorContextOf(placed, defaultSettingsOf()));
  expect(gradients).toHaveLength(1);
  expect(gradients[0]?.inner).toEqual({ x: CENTRE_POINT.x, y: CENTRE_POINT.y, radius: 0 });
  expect(gradients[0]?.outer).toEqual({ x: CENTRE_POINT.x, y: CENTRE_POINT.y, radius: RADIUS_REACH });
  expect(gradients[0]?.stops).toEqual([
    { offset: 0, color: FIRST_FILL_COLOR },
    { offset: 1, color: SECOND_FILL_COLOR },
  ]);
  const filled = paint.shapes[0]?.points ?? [];
  expect(filled[0]).toEqual(RADIUS_POINT);
  expect(filled[filled.length - 1]).toEqual(CENTRE_POINT);
});

test('the two edges and the arc paint as one line in the outline row the record declares', () => {
  const placed = placeSector([CENTRE_POINT, RADIUS_POINT, DIRECTION_POINT]);
  const { paint } = paintedSectorOf(sectorContextOf(placed, defaultSettingsOf()));
  expect(paint.paths).toHaveLength(1);
  const outline = paint.paths[0];
  expect(outline?.color).toBe(OUTLINE_COLOR);
  expect(outline?.width).toBe(OUTLINE_WIDTH);
  expect(outline?.dash).toEqual([]);
  const points = outline?.points ?? [];
  expect(points[0]).toEqual(RADIUS_POINT);
  expect(points[points.length - 1]).toEqual(CENTRE_POINT);
  // The arc ends as far from the centre as the first edge reaches, not at the distance the third anchor sits.
  expect(points[points.length - 2]?.x).toBeCloseTo(CENTRE_POINT.x, 6);
  expect(points[points.length - 2]?.y).toBeCloseTo(CENTRE_POINT.y - RADIUS_REACH, 6);
});

test('two anchors place only the first edge of a sector', () => {
  const placed = placeSector([CENTRE_POINT, RADIUS_POINT, DIRECTION_POINT]);
  const preview: GeometricDrawingContext = {
    ...sectorContextOf(placed, defaultSettingsOf()),
    anchors: placed.anchors.slice(0, 2),
    isPreview: true,
  };
  const { paint, gradients } = paintedSectorOf(preview);
  expect(gradients).toEqual([]);
  expect(paint.shapes).toHaveLength(0);
  expect(paint.paths).toHaveLength(1);
  expect(paint.paths[0]?.points).toEqual([CENTRE_POINT, RADIUS_POINT]);
});

test('dragging each handle moves only its own anchor of the sector', () => {
  const placed = placeSector([CENTRE_POINT, RADIUS_POINT, DIRECTION_POINT]);
  const handles = sectorHandles(sectorContextOf(placed, defaultSettingsOf()));
  const [centreAnchor, radiusAnchor, directionAnchor] = placed.anchors;
  const movedTo = anchorAt(placed.host, DRAG_POINT);
  expect(dragOf(handles, 'centre', placed, movedTo)).toEqual([movedTo, radiusAnchor, directionAnchor]);
  expect(dragOf(handles, 'radius', placed, movedTo)).toEqual([centreAnchor, movedTo, directionAnchor]);
  expect(dragOf(handles, 'direction', placed, movedTo)).toEqual([centreAnchor, radiusAnchor, movedTo]);
});
