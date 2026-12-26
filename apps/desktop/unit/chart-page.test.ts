// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { bars, installChartPage, mountChartController } from './helpers/chartPage';

test('a mounted controller paints its bars and restore puts the page globals back', async () => {
  const pageGetContext = HTMLCanvasElement.prototype.getContext;
  const pageMatchMedia = window.matchMedia;
  const pageResizeObserver = globalThis.ResizeObserver;
  const page = installChartPage();
  try {
    const controller = mountChartController(page);
    controller.replaceHistory(bars(50));
    controller.resetView();
    await page.paint();

    expect(controller.getData()).toHaveLength(50);
    const painted = [...page.host.querySelectorAll('canvas')].some((canvas) => {
      const calls = page.callsOf(canvas);
      return calls.fillRect.length + calls.strokes.length + calls.moveTo.length + calls.fillText.length > 0;
    });
    expect(painted).toBe(true);
    const range = controller.visibleRange();
    expect(range).not.toBeNull();
    expect(Number.isFinite(range?.from)).toBe(true);
    expect(Number.isFinite(range?.to)).toBe(true);
  } finally {
    page.restore();
  }
  expect(HTMLCanvasElement.prototype.getContext).toBe(pageGetContext);
  expect(window.matchMedia).toBe(pageMatchMedia);
  expect(globalThis.ResizeObserver).toBe(pageResizeObserver);
});
