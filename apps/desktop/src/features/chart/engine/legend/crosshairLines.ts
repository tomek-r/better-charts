import { dashPatternOf, dashRuns } from '../../../../shared/canvas/dashPatterns';
import type { ChartSizedLineAppearance } from '../surface/chartAppearance';
import type { ChartDrawTarget } from '../tools/toolContract';

/** One crosshair's pane position in CSS px; y is null while only the vertical line is drawn. */
export interface CrosshairPoint {
  readonly x: number;
  readonly y: number | null;
}

/**
 * A line through a CSS-px coordinate, in device pixels: the whole-pixel thickness the settings ask
 * for and the pixel the line starts at, centred on the pointer.
 */
function snappedLine(pointCss: number, pixelRatio: number, width: number): { start: number; thickness: number } {
  const thickness = Math.max(1, Math.round(width * pixelRatio));
  return { start: Math.round(pointCss * pixelRatio - thickness / 2), thickness };
}

/**
 * Draws full-width and full-height crosshair lines through a pane point, in the colour, dash and
 * thickness the chart's settings give the crosshair. They continue over both axes, so the engine's
 * time and price labels are visibly attached to them; a point without a y draws only the vertical line.
 */
export function drawCrosshairLines(
  target: ChartDrawTarget,
  point: CrosshairPoint,
  style: ChartSizedLineAppearance,
): void {
  if (target.layer.depth !== 'aboveTradingOverlays') {
    return;
  }
  // Filled rectangles in device pixels, not strokes: a stroke centred on an integer
  // coordinate covers half of each neighbouring pixel when its width is odd, which
  // blurs a 1px line into a 2px one at half alpha. A rectangle snapped to the grid
  // is exactly lineWidth pixels wide at every pixel ratio.
  const { horizontalPixelRatio, verticalPixelRatio, width, height } = target.bitmap;
  const { surface } = target.layer;
  const { color, style: lineStyle, width: lineWidth } = style;
  const pattern = dashPatternOf(lineStyle);
  target.bitmap.withContext((context) => {
    context.fillStyle = color;
    if (surface !== 'priceAxis') {
      const { start, thickness } = snappedLine(point.x, horizontalPixelRatio, lineWidth);
      for (const dash of dashRuns(height, pattern, verticalPixelRatio)) {
        context.fillRect(start, dash.start, thickness, dash.run);
      }
    }
    if (point.y !== null && surface !== 'timeAxis' && surface !== 'otherPane') {
      const { start, thickness } = snappedLine(point.y, verticalPixelRatio, lineWidth);
      for (const dash of dashRuns(width, pattern, horizontalPixelRatio)) {
        context.fillRect(dash.start, start, dash.run, thickness);
      }
    }
  });
}
