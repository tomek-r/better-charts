import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import type { ChartToolPlugin } from '../chartToolPlugin';
import { extendInputs } from '../geometry/lineSettingsSchemas';
import { formatAngleDegrees } from '../geometry/lineGeometry';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import { createTwoPointLinePlugin, type TwoPointLineGeometry } from './linePluginFactory';
import { LINE_ICON_FRAME, lineStyles, TREND_ANGLE_STATS_MEASURES, twoPointAnchorStyleInputs } from './lineSettings';

/** The share of the line's length the angle's horizontal reference reaches, held in a readable band. */
const REFERENCE_RADIUS_SHARE = 0.45;
const REFERENCE_MIN_RADIUS = 24;
const REFERENCE_MAX_RADIUS = 56;

/** The dash of both the reference and the arc: the sparse dots the chart draws its dotted lines in. */
const REFERENCE_DASH: readonly number[] = [2, 3];

/** How far the degrees stand past the reference's end, and the font they are written in. */
const DEGREES_GAP = 6;
const DEGREES_FONT = '11px system-ui, sans-serif';

/**
 * The trend angle: the solid segment between its two anchors, a dotted horizontal reference running right
 * from the first one, a dotted arc sweeping from that reference to the line, and the degrees written in the
 * line's own colour past the reference's end. Its Style options are the ones its own anchors carry — the
 * middle point and the price labels — because it has no line ends to choose, and its Stats card counts only
 * the prices and the bars it spans, standing past its right end while the drawing is selected, since its own
 * arc already writes the angle.
 */
export const trendAnglePlugin: ChartToolPlugin<'trendAngle'> = createTwoPointLinePlugin({
  id: 'trendAngle',
  label: 'Trend angle',
  icon: {
    node: (
      <>
        <path d="M6.3 19.2 21 5.5" />
        <path d="M6.8 20.5H22" />
        <path d="M14 20.5a9 9 0 0 0-2.5-6.2" />
        <circle cx="5" cy="20.5" r="1.8" />
      </>
    ),
    ...LINE_ICON_FRAME,
  },
  withText: false,
  inputs: extendInputs(),
  styles: lineStyles(),
  ends: { left: 'input', right: 'input' },
  styleInputs: twoPointAnchorStyleInputs(),
  stats: { measures: TREND_ANGLE_STATS_MEASURES },
  decorate: paintTrendAngleReference,
});

/** The angle's dotted reference and arc, and the degrees that read the angle they enclose. */
function paintTrendAngleReference(
  target: ChartDrawingPaintTarget,
  _context: GeometricDrawingContext,
  line: TwoPointLineGeometry,
): void {
  const paint = target.context;
  const dx = line.p2.x - line.p1.x;
  const dy = line.p2.y - line.p1.y;
  const radius = Math.min(
    REFERENCE_MAX_RADIUS,
    Math.max(REFERENCE_MIN_RADIUS, Math.hypot(dx, dy) * REFERENCE_RADIUS_SHARE),
  );
  // The pane's y grows downward, so the canvas angle is the slope the pane shows, measured clockwise.
  const sweep = Math.atan2(dy, dx);
  paint.save();
  paint.strokeStyle = line.style.color;
  paint.lineWidth = line.style.width;
  paint.setLineDash([...REFERENCE_DASH]);
  paint.beginPath();
  paint.moveTo(line.p1.x, line.p1.y);
  paint.lineTo(line.p1.x + radius, line.p1.y);
  paint.moveTo(line.p1.x + radius, line.p1.y);
  paint.arc(line.p1.x, line.p1.y, radius, 0, sweep, sweep < 0);
  paint.stroke();
  paint.font = DEGREES_FONT;
  paint.fillStyle = line.style.color;
  paint.textAlign = 'left';
  paint.textBaseline = 'middle';
  paint.fillText(
    formatAngleDegrees(line.p1.x, line.p1.y, line.p2.x, line.p2.y),
    line.p1.x + radius + DEGREES_GAP,
    line.p1.y,
  );
  paint.restore();
}
