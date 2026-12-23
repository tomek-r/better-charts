import { palette } from '../../../shared/theme/palette';
import type { SettingStyleDefinition } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolIconSpec } from '../chartToolPlugin';
import { midpointOf } from '../geometry/canvasDraw';
import { fillColorDef, readFillStyle } from '../geometry/lineSettingsSchemas';
import type { PanePoint } from '../geometry/lineGeometry';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import { noteAnchorPoint, notePluginOf } from './noteDrawing';

/**
 * The Flag mark tool: one anchor where a pole rises with a notched flag at its top. The pole, flag and
 * hit box live here; the shared note anchor, handle and plugin shape come from `noteDrawing`.
 */

/** The row id of the flag's colour. */
const FLAG_COLOR_STYLE_ID = 'flagColor';

/** The pole's width and height in pane CSS px, rising from its foot at the anchor. */
const POLE_WIDTH = 1;
const POLE_HEIGHT = 20;

/** Where the flag hangs on the pole and how large it is, its notch cut into the right edge. */
const FLAG_OFFSET_X = 2;
const FLAG_WIDTH = 17;
const FLAG_HEIGHT = 10;
const FLAG_NOTCH_DEPTH = 3;
const FLAG_CORNER_RADIUS = 1.5;

/** The press box above and right of the anchor that covers the pole and the flag. */
const FLAG_HIT_WIDTH = FLAG_OFFSET_X + FLAG_WIDTH;

/** The Style tab: the flag's colour. */
const FLAG_MARK_STYLES: readonly SettingStyleDefinition[] = [
  fillColorDef(FLAG_COLOR_STYLE_ID, 'Flag', palette.selection),
];

/** The icon: a pole with a notched flag near its top. */
const FLAG_MARK_ICON: ChartToolIconSpec = {
  node: (
    <>
      <path d="M 8.5 4.5 V 21.5" />
      <path d="M 8.5 5.5 H 20.5 L 17.5 9.5 L 20.5 13.5 H 8.5 Z" />
    </>
  ),
  ...LINE_ICON_FRAME,
};

/** The Flag mark tool: one anchor with a pole and a notched flag rising from it. */
export const flagMarkPlugin = notePluginOf({
  id: 'flagMark',
  label: 'Flag mark',
  icon: FLAG_MARK_ICON,
  toolbarStyle: { fillColorId: FLAG_COLOR_STYLE_ID },
  inputs: [],
  styles: FLAG_MARK_STYLES,
  paint: paintFlagMark,
  hitTest: hitFlagMark,
});

/** Paints one flag mark: the pole from its foot up, then the flag at the pole's top. */
function paintFlagMark(target: ChartDrawingPaintTarget, context: GeometricDrawingContext): void {
  const foot = flagFootOf(context);
  if (foot === null) {
    return;
  }
  const canvas = target.context;
  const color = readFillStyle(context.settings, FLAG_COLOR_STYLE_ID).color;
  canvas.save();
  paintPole(canvas, foot);
  paintFlag(canvas, foot, color);
  canvas.restore();
}

/** The flag's foot on the pane, rounded to whole px so the pole and flag stay crisp. */
function flagFootOf(context: GeometricDrawingContext): PanePoint | null {
  const point = noteAnchorPoint(context);
  return point === null ? null : { x: Math.round(point.x), y: Math.round(point.y) };
}

/** Paints the pole: a 1 px column in the muted colour, rising from the foot. */
function paintPole(canvas: CanvasRenderingContext2D, foot: PanePoint): void {
  canvas.fillStyle = palette.muted;
  canvas.fillRect(foot.x, foot.y - POLE_HEIGHT, POLE_WIDTH, POLE_HEIGHT);
}

/** Paints the flag at the pole's top in the chosen colour, its right edge notched. */
function paintFlag(canvas: CanvasRenderingContext2D, foot: PanePoint, color: string): void {
  canvas.beginPath();
  traceFlagOutline(canvas, flagCornersOf(foot));
  canvas.fillStyle = color;
  canvas.fill();
}

/** The flag's corners in order: its top and bottom edges against the pole, then its notched right edge. */
function flagCornersOf(foot: PanePoint): readonly PanePoint[] {
  const left = foot.x + FLAG_OFFSET_X;
  const top = foot.y - POLE_HEIGHT;
  const right = left + FLAG_WIDTH;
  const bottom = top + FLAG_HEIGHT;
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right - FLAG_NOTCH_DEPTH, y: top + FLAG_HEIGHT / 2 },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
}

/** Traces the flag's corners with slightly rounded joins, ready to fill. */
function traceFlagOutline(canvas: CanvasRenderingContext2D, corners: readonly PanePoint[]): void {
  const start = midpointOf(corners[0], corners[1]);
  canvas.moveTo(start.x, start.y);
  for (let index = 1; index < corners.length; index += 1) {
    const corner = corners[index];
    const next = corners[(index + 1) % corners.length];
    canvas.arcTo(corner.x, corner.y, next.x, next.y, FLAG_CORNER_RADIUS);
  }
  canvas.arcTo(corners[0].x, corners[0].y, corners[1].x, corners[1].y, FLAG_CORNER_RADIUS);
  canvas.closePath();
}

/** Whether a press selects the flag mark: inside the box above and right of its foot. */
function hitFlagMark(x: number, y: number, context: GeometricDrawingContext): boolean {
  const foot = flagFootOf(context);
  if (foot === null) {
    return false;
  }
  return x >= foot.x && x <= foot.x + FLAG_HIT_WIDTH && y >= foot.y - POLE_HEIGHT && y <= foot.y;
}
