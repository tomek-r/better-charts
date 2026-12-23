import { withOpacityPercent } from '../../../shared/theme/hexColor';
import type { ChartDrawingRules } from '../../chart/engine/drawings/toolDrawings';
import { settingInput, type SettingValues } from '../../chart/engine/settings/settingInputs';
import { SETTING_STYLE_LINE_WIDTHS, type SettingStyleColor } from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { drawFillPolygon, drawLineEndArrow } from '../geometry/canvasDraw';
import { pointInPolygon, type PanePoint } from '../geometry/lineGeometry';
import { fillColorDef, readFillStyle } from '../geometry/lineSettingsSchemas';
import {
  LEFT_END_INPUT_ID,
  LINE_END_CHOICES,
  LINE_ICON_FRAME,
  RIGHT_END_INPUT_ID,
  type LineEndStyle,
} from '../lines/lineSettings';
import { pathArrowEnds } from '../shapes/pathPlugin';
import {
  createBrushPlugin,
  hitsStroke,
  paintStrokePath,
  readStrokeInk,
  readStrokeWidth,
  STROKE_TOOLBAR_STYLE,
  strokeColorStyle,
  strokeLineStyle,
  strokeWidthInput,
  type BrushDrawing,
  type StrokeInk,
} from './strokePlugin';

/**
 * The Brush: one freehand stroke per gesture, painted in its own colour and width as one smoothed line, with the
 * area the stroke encloses filled behind it while that background is on and an arrowhead on either end its
 * Start and End choices ask for. A press selects it within its line, its width, or the fill it encloses.
 */

/** The colour a Brush starts in. */
const BRUSH_COLOR = '#00bcd4';

/** The width a Brush starts at, in pane CSS px: the two pixels every line drawing starts with. */
const BRUSH_WIDTH = 2;

/** The alpha a Brush's background starts at, as a whole percent: the stroke's own colour, shaded. */
const BRUSH_BACKGROUND_OPACITY_PERCENT = 20;

/** The style id a Brush stores the fill of the area its stroke encloses under. */
export const BRUSH_BACKGROUND_STYLE_ID = 'background';

/** The end choice both of a Brush's ends start at: a plain stroke, with no arrowhead on either end. */
const NORMAL_END: LineEndStyle = 'normal';

/** The rows a Brush places its stroke with: where its two ends wear an arrowhead, and the width it paints at. */
const BRUSH_INPUTS: ChartDrawingRules['inputs'] = [
  settingInput('enum', LEFT_END_INPUT_ID, 'Start', NORMAL_END, { options: LINE_END_CHOICES }),
  settingInput('enum', RIGHT_END_INPUT_ID, 'End', NORMAL_END, { options: LINE_END_CHOICES }),
  strokeWidthInput(BRUSH_WIDTH, SETTING_STYLE_LINE_WIDTHS),
];

/** The Style rows a Brush carries: its own colour, and the background the area it encloses is filled with. */
const BRUSH_STYLES: ChartDrawingRules['styles'] = [strokeColorStyle(BRUSH_COLOR), brushBackgroundStyle()];

export const brushPlugin: ChartToolPlugin<'brush'> = createBrushPlugin(
  {
    id: 'brush',
    label: 'Brush',
    icon: {
      node: (
        <>
          <path d="M10.2 13 18 4.8c1-1 2.6-1.1 3.5-.2s.8 2.5-.2 3.5L13 15.8Z" />
          <path d="M10.2 13c-2.4 0-3.7 1.5-3.9 3.6-.1 1.9-.8 3-2.3 3.8 3.7 1.4 8.8.5 9-4.6" />
        </>
      ),
      ...LINE_ICON_FRAME,
    },
    inputs: BRUSH_INPUTS,
    styles: BRUSH_STYLES,
    toolbarStyle: {
      ...STROKE_TOOLBAR_STYLE,
      fillColorId: BRUSH_BACKGROUND_STYLE_ID,
      fillShownWhileOn: true,
    },
  },
  { paint: paintBrush, hitTest: hitsBrush },
);

/** A Brush's background: its own colour at a fifth of its opacity, behind the stroke once the user turns it on. */
function brushBackgroundStyle(): SettingStyleColor {
  const background = withOpacityPercent(BRUSH_COLOR, BRUSH_BACKGROUND_OPACITY_PERCENT);
  return fillColorDef(BRUSH_BACKGROUND_STYLE_ID, 'Background', background, false);
}

/**
 * A Brush on the pane: the background the stroke encloses while that is on, the stroke itself as one smoothed
 * line, and then the arrowheads a finished stroke's ends ask for. A half-drawn stroke stays an open line.
 */
export function paintBrush(target: ChartDrawingPaintTarget, { context, points }: BrushDrawing): void {
  const ink = readStrokeInk(context.settings, BRUSH_WIDTH);
  if (!context.isPreview) {
    paintBrushBackground(target.context, points, context.settings);
  }
  paintStrokePath(target.context, points, ink);
  if (context.isPreview) {
    return;
  }
  paintBrushArrowEnds(target.context, points, ink, context.settings);
}

/** The area the stroke encloses, filled while the Brush's background is on and left open while it is off. */
function paintBrushBackground(
  ctx: CanvasRenderingContext2D,
  points: readonly PanePoint[],
  settings: SettingValues,
): void {
  const background = readFillStyle(settings, BRUSH_BACKGROUND_STYLE_ID);
  if (!background.visible) {
    return;
  }
  drawFillPolygon(ctx, points, background.color);
}

/** The arrowheads a finished Brush paints, one at each end its Start and End choices ask one for. */
function paintBrushArrowEnds(
  ctx: CanvasRenderingContext2D,
  points: readonly PanePoint[],
  ink: StrokeInk,
  settings: SettingValues,
): void {
  for (const { tip, behind } of pathArrowEnds(points, settings)) {
    drawLineEndArrow(ctx, tip, behind, strokeLineStyle(ink));
  }
}

/** Whether a press selects a Brush: inside the fill it paints while that is on, or within the stroke it paints. */
export function hitsBrushStroke(x: number, y: number, points: readonly PanePoint[], settings: SettingValues): boolean {
  const background = readFillStyle(settings, BRUSH_BACKGROUND_STYLE_ID);
  if (background.visible && pointInPolygon(x, y, points)) {
    return true;
  }
  return hitsStroke(x, y, points, readStrokeWidth(settings, BRUSH_WIDTH));
}

/** Whether a press selects a Brush drawing, read from the smoothed pane points its anchors name. */
function hitsBrush(x: number, y: number, { context, points }: BrushDrawing): boolean {
  return hitsBrushStroke(x, y, points, context.settings);
}
