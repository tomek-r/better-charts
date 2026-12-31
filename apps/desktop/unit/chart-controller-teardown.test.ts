// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { ChartOverlayState } from '../src/features/chart/engine/surface/buildChartPlugins';
import { installChartPage, mountChartController } from './helpers/chartPage';

/** The hit a paint leaves behind: its price lookup belongs to the chart that painted it. */
const PAINTED_HIT = { toPrice: () => 0 };

/** The prices the price lines are drawn at, so a teardown clearing their painted hit is visible. */
const PAINTED_BID_Y = 101;
const PAINTED_ASK_Y = 99;
const PAINTED_PRICE_LINE_HIT = { askY: PAINTED_ASK_Y, bidY: PAINTED_BID_Y };

/** The overlay state a mounted chart paints its hit areas into, which only the controller holds. */
function overlayStateOf(controller: ChartController): ChartOverlayState {
  return (controller as unknown as { overlayState: ChartOverlayState }).overlayState;
}

describe('ChartController teardown', () => {
  it('empties the painted hit areas so a workspace keeping them keeps no destroyed chart', () => {
    const page = installChartPage();
    try {
      const controller = mountChartController(page);
      const overlay = overlayStateOf(controller);
      overlay.positions.hit = PAINTED_HIT;
      overlay.staged.hit = PAINTED_HIT;
      overlay.priceLines.hit = PAINTED_PRICE_LINE_HIT;

      controller.destroy();

      expect(overlay.positions.hit).toEqual({});
      expect(overlay.staged.hit).toEqual({});
      expect(overlay.priceLines.hit).toEqual({});
    } finally {
      page.restore();
    }
  });
});
