import type { ChartDrawingRules } from '../../chart/engine/drawings/toolDrawings';
import {
  settingInput,
  type SettingInputDefinition,
  type SettingValues,
} from '../../chart/engine/settings/settingInputs';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { drawLineEndArrow } from '../geometry/canvasDraw';
import type { PanePoint } from '../geometry/lineGeometry';
import { lineStyleDef, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  LEFT_END_INPUT_ID,
  LINE_END_CHOICES,
  LINE_ICON_FRAME,
  RIGHT_END_INPUT_ID,
  readLineEnd,
  type LineEndStyle,
} from '../lines/lineSettings';
import {
  createMultiPointPlugin,
  MIN_DRAWING_POINTS,
  multiPointPoints,
  nearOutline,
  pathPlacementPress,
  strokeOutline,
  type MultiPointDrawing,
} from './multiPointShape';
import { anchorHandles } from './polygonShapePlugin';
import { readShapeBorder, SHAPE_BORDER_STYLE_ID } from './shapeSettings';

/**
 * The path: a chain of points that takes a press for every point until the user ends it, painted as one open
 * line and never filled. Both of its ends carry the Normal/Arrow choice its settings offer, named after the
 * first and the last point it was drawn across, the last one an arrowhead until the user says otherwise, and a
 * press selects the path within the hit tolerance of the line alone, since a path closes no area.
 */

/** The colour a Path starts its line in. */
const PATH_COLOR = '#2962ff';

/** The width a Path's line starts at, in CSS px. */
const PATH_LINE_WIDTH = 2;

/** The input id a Path's Start choice is stored under: the id a line's own Left end choice uses too. */
const PATH_START_END_ID = LEFT_END_INPUT_ID;

/** The input id a Path's End choice is stored under: the id a line's own Right end choice uses too. */
const PATH_END_ID = RIGHT_END_INPUT_ID;

/** One end choice of a Path: the point it names and the way that point ends until the user says otherwise. */
function pathEndInput(inputId: string, title: string, defaultEnd: LineEndStyle): SettingInputDefinition {
  return settingInput('enum', inputId, title, defaultEnd, { options: LINE_END_CHOICES });
}

/**
 * The Inputs a Path offers: how each of the two points the presses placed ends. Start names the first point and
 * End the last one, whichever way the path runs across the pane, so a placed Path ends in an arrowhead on its
 * last point until the user says otherwise.
 */
const PATH_INPUTS: readonly SettingInputDefinition[] = [
  pathEndInput(PATH_START_END_ID, 'Start', 'normal'),
  pathEndInput(PATH_END_ID, 'End', 'arrow'),
];

/** The Style rows a Path carries: its line alone, since a Path closes no area to fill. */
const PATH_STYLE_ROWS: readonly SettingStyleDefinition[] = [
  lineStyleDef(SHAPE_BORDER_STYLE_ID, 'Line', {
    visible: true,
    color: PATH_COLOR,
    width: PATH_LINE_WIDTH,
    style: 'solid',
  }),
];

/** The rules of a Path: its two end choices, its line and the points one of its records holds. */
const PATH_RULES: ChartDrawingRules = {
  inputs: PATH_INPUTS,
  styles: PATH_STYLE_ROWS,
  points: multiPointPoints(),
};

export const pathPlugin: ChartToolPlugin<'path'> = createMultiPointPlugin(
  {
    id: 'path',
    label: 'Path',
    icon: {
      node: <path d="M4 19L9 8L15 14L22 6" />,
      ...LINE_ICON_FRAME,
    },
    toolbarStyle: { lineStyleId: SHAPE_BORDER_STYLE_ID },
    rules: PATH_RULES,
    placementPress: pathPlacementPress,
    handlesFor: anchorHandles,
  },
  { paint: paintPath, hitTest: hitsPath },
);

/** A Path painted: the segments it has placed in its own line, with the arrowheads a placed one asks for. */
function paintPath(target: ChartDrawingPaintTarget, { context, points }: MultiPointDrawing): void {
  const border = readShapeBorder(context.settings);
  strokeOutline(target.context, points, border);
  if (context.isPreview) {
    return;
  }
  paintPathEnds(target.context, points, border, context.settings);
}

/** One end of a placed Path that wears an arrowhead: the point it sits on and the point behind it. */
export interface PathArrowEnd {
  readonly tip: PanePoint;
  readonly behind: PanePoint;
}

/**
 * The ends of a placed Path that wear an arrowhead: the Start choice names the first point the path was drawn
 * from and the End choice names the last point it was drawn to, whichever side of the pane each stands on.
 */
export function pathArrowEnds(points: readonly PanePoint[], settings: SettingValues): readonly PathArrowEnd[] {
  if (points.length < MIN_DRAWING_POINTS) {
    return [];
  }
  const lastIndex = points.length - 1;
  const ends: PathArrowEnd[] = [];
  if (readLineEnd(settings, PATH_START_END_ID) === 'arrow') {
    ends.push({ tip: points[0], behind: points[1] });
  }
  if (readLineEnd(settings, PATH_END_ID) === 'arrow') {
    ends.push({ tip: points[lastIndex], behind: points[lastIndex - 1] });
  }
  return ends;
}

/** The arrowheads a placed Path's ends wear, each pointing away along the line the path draws there. */
function paintPathEnds(
  ctx: CanvasRenderingContext2D,
  points: readonly PanePoint[],
  border: LineDrawStyle,
  settings: SettingValues,
): void {
  for (const { tip, behind } of pathArrowEnds(points, settings)) {
    drawLineEndArrow(ctx, tip, behind, border);
  }
}

/** Whether a pane press selects a Path: within the hit tolerance of a segment it draws, and never inside it. */
function hitsPath(x: number, y: number, { points }: MultiPointDrawing): boolean {
  return nearOutline(x, y, points);
}
