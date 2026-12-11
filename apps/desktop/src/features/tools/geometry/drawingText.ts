import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import {
  readLineText,
  readTextBold,
  readTextColor,
  readTextFontSize,
  readTextHAlign,
  readTextItalic,
  readTextVAlign,
} from '../lines/lineSettings';
import { drawAngledLineText, type LineTextOrientation } from './canvasDraw';
import type { PaneSegment } from './lineGeometry';
import type { GeometricDrawingContext } from './pointDrawingTool';

/**
 * The inline text a drawing carries, drawn along the segment it was painted on, and the + Add text cue while
 * it has none and is selected, which is also the box a press on the cue is matched against. A label written
 * along its line is the default every drawing without a Text orientation choice keeps.
 */
export function paintDrawingText(
  context: GeometricDrawingContext,
  target: ChartDrawingPaintTarget,
  { x1, y1, x2, y2 }: PaneSegment,
  orientation: LineTextOrientation = 'alongLine',
): void {
  // While the editor is open on this drawing it draws the text itself, so the drawing paints none and
  // reports no cue: the press that ends the edit belongs to the pointerdown listener, not to the chart.
  if (context.editingText === true) {
    context.setTextHitBox?.(undefined);
    return;
  }
  const { hitBox } = drawAngledLineText(target.context, x1, y1, x2, y2, readLineText(context.settings), {
    color: readTextColor(context.settings),
    fontSize: readTextFontSize(context.settings),
    bold: readTextBold(context.settings),
    italic: readTextItalic(context.settings),
    vAlign: readTextVAlign(context.settings),
    hAlign: readTextHAlign(context.settings),
    orientation,
    selected: context.selected,
  });
  context.setTextHitBox?.(hitBox);
}
