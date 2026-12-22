import { withOpacityPercent } from '../../../shared/theme/hexColor';
import type { ChartDrawingRules } from '../../chart/engine/drawings/toolDrawings';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../chartToolPlugin';
import type { PanePoint } from '../geometry/lineGeometry';
import { LINE_ICON_FRAME } from '../lines/lineSettings';
import {
  createBrushPlugin,
  hitsStroke,
  paintStrokePath,
  readStrokeInk,
  readStrokeWidth,
  STROKE_COLOR_STYLE_ID,
  strokeColorStyle,
  strokeWidthInput,
  type BrushDrawing,
} from './strokePlugin';

/**
 * The Highlighter: one freehand stroke per gesture, wide and translucent, painted as a single path so it never
 * darkens where it crosses itself. It has no ends to choose and no area to fill, so its colour and its width are
 * all it carries, and a press selects it anywhere within the width it paints at.
 */

/** The colour a Highlighter starts in: a red pen, laid down at a fifth of its opacity so the bars read through it. */
const HIGHLIGHTER_COLOR = '#f23645';

/** The alpha a Highlighter lays its colour down at, as a whole percent. */
const HIGHLIGHTER_OPACITY_PERCENT = 20;

/** The width a Highlighter starts at, in pane CSS px: one of the eight widths it offers. */
const HIGHLIGHTER_WIDTH = 20;

/** The widths a Highlighter offers, in pane CSS px: steps from a thin mark to a band that covers whole candles. */
const HIGHLIGHTER_WIDTHS: readonly number[] = [8, 12, 20, 32, 48, 64, 80, 96];

/** The rows a Highlighter places its stroke with: its width alone, since its ends and its area are not its to set. */
const HIGHLIGHTER_INPUTS: ChartDrawingRules['inputs'] = [strokeWidthInput(HIGHLIGHTER_WIDTH, HIGHLIGHTER_WIDTHS)];

/** The Style rows a Highlighter carries: the pen's colour alone, at the fifth of its opacity it lays down. */
const HIGHLIGHTER_STYLES: ChartDrawingRules['styles'] = [
  strokeColorStyle(withOpacityPercent(HIGHLIGHTER_COLOR, HIGHLIGHTER_OPACITY_PERCENT)),
];

export const highlighterPlugin: ChartToolPlugin<'highlighter'> = createBrushPlugin(
  {
    id: 'highlighter',
    label: 'Highlighter',
    icon: {
      node: <path d="M4 12h16" />,
      ...LINE_ICON_FRAME,
    },
    inputs: HIGHLIGHTER_INPUTS,
    styles: HIGHLIGHTER_STYLES,
    toolbarStyle: { fillColorId: STROKE_COLOR_STYLE_ID },
  },
  { paint: paintHighlighter, hitTest: hitsHighlighter },
);

/** A Highlighter on the pane: its stroke as one smoothed path, round at every join and cap, over the bars. */
export function paintHighlighter(target: ChartDrawingPaintTarget, { context, points }: BrushDrawing): void {
  paintStrokePath(target.context, points, readStrokeInk(context.settings, HIGHLIGHTER_WIDTH));
}

/** Whether a press selects a Highlighter: anywhere inside the band its width paints the stroke as. */
export function hitsHighlighterStroke(
  x: number,
  y: number,
  points: readonly PanePoint[],
  settings: SettingValues,
): boolean {
  return hitsStroke(x, y, points, readStrokeWidth(settings, HIGHLIGHTER_WIDTH));
}

/** Whether a press selects a Highlighter drawing, read from the smoothed pane points its anchors name. */
function hitsHighlighter(x: number, y: number, { context, points }: BrushDrawing): boolean {
  return hitsHighlighterStroke(x, y, points, context.settings);
}
