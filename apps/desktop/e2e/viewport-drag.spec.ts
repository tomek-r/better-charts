import { expect, test, type Page } from '@playwright/test';
import { holdIdleCallbacks } from './helpers/tauriStub';
import { emitLiveBar, emitLiveBars, loadViewportWindow, type LiveBarPrices } from './helpers/viewportHarness';

test.beforeEach(async ({ page }) => {
  await holdIdleCallbacks(page);
});

test('a bar arriving mid-drag does not shift the bars away from the pointer', async ({ page }) => {
  await loadViewportWindow(page);
  const grabbed = await page.evaluate(() => {
    const chart = window.__chartTest!;
    const bar = chart.data().at(-21)!;
    const host = document.querySelector('.chart-host')!.getBoundingClientRect();
    return {
      timeMs: bar.time * 1000,
      x: host.left + chart.timeToX(bar.time * 1000),
      y: host.top + chart.priceScale().paneHeight / 2,
    };
  });
  const barX = () =>
    page.evaluate((timeMs) => {
      const host = document.querySelector('.chart-host')!.getBoundingClientRect();
      return host.left + window.__chartTest!.timeToX(timeMs);
    }, grabbed.timeMs);

  await page.mouse.move(grabbed.x, grabbed.y);
  await page.mouse.down();
  await page.mouse.move(grabbed.x - 60, grabbed.y, { steps: 6 });
  const beforeBar = await barX();
  const newestTime = await emitLiveBar(page);
  await page.mouse.move(grabbed.x - 100, grabbed.y, { steps: 6 });

  // The grabbed bar keeps following the pointer, new bar or not.
  expect(await barX()).toBeCloseTo(beforeBar - 40, 0);

  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.__chartTest!.data().at(-1)!.time)).toBe(newestTime);
});

test('a right-click on the pane does not hold live bars back', async ({ page }) => {
  await loadViewportWindow(page);
  const center = await page.evaluate(() => {
    const host = document.querySelector('.chart-host')!.getBoundingClientRect();
    return { x: host.left + host.width / 2, y: host.top + host.height / 2 };
  });
  await page.mouse.move(center.x, center.y);
  // The context menu would swallow the release, so the button stays down here.
  await page.mouse.down({ button: 'right' });
  const newestTime = await emitLiveBar(page);
  await expect.poll(() => page.evaluate(() => window.__chartTest!.data().at(-1)!.time)).toBe(newestTime);
  await page.mouse.up({ button: 'right' });
});

/** How far a drag moves the pointer, and in how many steps, so the press reads as a real drag. */
const DRAG_DISTANCE_PX = 40;
const DRAG_STEPS = 6;

/** A press just inside the price axis column, clear of the A/L toggles. */
const PRICE_AXIS_PRESS_INSET_PX = 3;

/** A press on the time axis, which lies just below the pane. */
const TIME_AXIS_PRESS_OFFSET_PX = 8;

/** The forming bar's gap: a candle at the chart's newest bar time repaints that bar. */
const FORMING_TICK_GAP = 0;

/** A forming tick closing away from the window's 1.0855, so a repaint is observable. */
const FORMED_TICK_PRICES: LiveBarPrices = {
  open: '1.0850',
  high: '1.0990',
  low: '1.0840',
  close: '1.0980',
};

type DragTarget = 'pane' | 'priceAxis' | 'timeAxis';

interface DragGrab {
  target: DragTarget;
  name: string;
  dragX: number;
  dragY: number;
}

/** The three places the left button may hold on the chart host, each named for the report. */
const DRAG_GRABS: readonly DragGrab[] = [
  { target: 'pane', name: 'the pane', dragX: -DRAG_DISTANCE_PX, dragY: 0 },
  { target: 'priceAxis', name: 'the price axis', dragX: 0, dragY: -DRAG_DISTANCE_PX },
  { target: 'timeAxis', name: 'the time axis', dragX: -DRAG_DISTANCE_PX, dragY: 0 },
];

interface GrabPoint {
  x: number;
  y: number;
}

/** Where the press for `target` lands, in page coordinates, measured off the chart host box. */
function grabPoint(page: Page, target: DragTarget): Promise<GrabPoint> {
  return page.evaluate(
    ({ pressTarget, priceAxisInset, timeAxisOffset }) => {
      const host = document.querySelector('.chart-host')!.getBoundingClientRect();
      const { axisWidth, paneHeight } = window.__chartTest!.priceScale();
      const paneMiddleX = host.left + (host.width - axisWidth) / 2;
      const paneMiddleY = host.top + paneHeight / 2;
      if (pressTarget === 'priceAxis') {
        return { x: host.left + host.width - axisWidth + priceAxisInset, y: paneMiddleY };
      }
      if (pressTarget === 'timeAxis') {
        return { x: paneMiddleX, y: host.top + paneHeight + timeAxisOffset };
      }
      return { x: paneMiddleX, y: paneMiddleY };
    },
    { pressTarget: target, priceAxisInset: PRICE_AXIS_PRESS_INSET_PX, timeAxisOffset: TIME_AXIS_PRESS_OFFSET_PX },
  );
}

for (const grab of DRAG_GRABS) {
  test(`a tick on the forming bar repaints at once while ${grab.name} is dragged`, async ({ page }) => {
    await loadViewportWindow(page);
    const press = await grabPoint(page, grab.target);
    await page.mouse.move(press.x, press.y);
    await page.mouse.down();
    await page.mouse.move(press.x + grab.dragX, press.y + grab.dragY, { steps: DRAG_STEPS });
    await emitLiveBars(page, [FORMING_TICK_GAP], FORMED_TICK_PRICES);

    // The button is still down: a forming tick moves the right edge nothing, so it must already be drawn.
    await expect
      .poll(() => page.evaluate(() => window.__chartTest!.data().at(-1)!.close))
      .toBe(Number(FORMED_TICK_PRICES.close));
    await page.mouse.up();
  });
}
