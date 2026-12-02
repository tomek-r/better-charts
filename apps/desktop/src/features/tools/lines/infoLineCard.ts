import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import type { TwoPointLineGeometry } from './lineDecorations';
import { cardRowsOf, type LineCardRow } from './lineCard';
import { lineMeasureTextsOf, priceChangeRowOf } from './lineMeasures';
import { paintStatsCard, STATS_MEASURE_SWITCHES } from './lineStatsCard';
import { joinText, pairText } from './lineStats';

/**
 * The card the info line floats beside its segment: three rows of measured facts about the line, each led by
 * a small glyph, in the dark panel TradingView's info line uses. The rows follow the drawing's own Stats
 * switches, so a drawing with every switch off paints no card at all, and the card takes the seat its Stats
 * position names — past the line's right end, short of its left one, or over its midpoint — always inside the
 * plot area. It shows while the drawing is selected, or always while Always show stats is on, which is what
 * an info line starts with, and never in a placement preview.
 */

/** Paints the info line's card in its Stats seat, and nothing while the drawing hides it or every row is off. */
export function drawInfoLineCard(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  line: TwoPointLineGeometry,
): void {
  paintStatsCard(target.context, context, line, rowsOf(context, line));
}

/** The rows the drawing's switches leave on, top to bottom. */
function rowsOf(context: GeometricDrawingContext, line: TwoPointLineGeometry): LineCardRow[] {
  const texts = lineMeasureTextsOf(context, line, STATS_MEASURE_SWITCHES);
  return cardRowsOf([
    { icon: 'verticalRange', text: priceChangeRowOf(texts) },
    { icon: 'barSpan', text: joinText([pairText(texts.bars, texts.duration), texts.distance]) },
    { icon: 'angle', text: texts.angle },
  ]);
}
