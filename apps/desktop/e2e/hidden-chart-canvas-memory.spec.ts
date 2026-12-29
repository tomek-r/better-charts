import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { chartTab, EURUSD_CHART_ID, openThreeTabs } from './helpers/chartTabsPage';
import { expectChartsDrawn } from './helpers/chartGridPage';
import { waitForPaint } from './helpers/viewportHarness';
import { eurusdFormingBar, pushEvent, STUB_M5_INTERVAL_MS } from './helpers/tauriStub';

/** How much smaller the window gets while the chart is hidden. */
const NARROWER_BY_PX = 100;
const LOWER_BY_PX = 80;

function hostCanvasSizes(page: Page, visible: boolean): Promise<Array<[number, number]>> {
  return page.evaluate((showVisible) => {
    const hosts = Array.from(document.querySelectorAll('.chart-host')).filter(
      (host) => host.checkVisibility({ visibilityProperty: true }) === showVisible,
    );
    return hosts.flatMap((host) =>
      Array.from(host.querySelectorAll('canvas'), (canvas): [number, number] => [canvas.width, canvas.height]),
    );
  }, visible);
}

async function waitForEmptyHiddenCanvases(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const sizes = await hostCanvasSizes(page, false);
      return sizes.length > 0 && sizes.every(([width, height]) => width === 0 && height === 0);
    })
    .toBe(true);
}

function largestVisibleCanvasHasManyColors(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const canvases = Array.from(document.querySelectorAll('.chart-host'))
      .filter((host) => host.checkVisibility({ visibilityProperty: true }))
      .flatMap((host) => Array.from(host.querySelectorAll('canvas')));
    const largest = canvases.reduce<HTMLCanvasElement | undefined>(
      (best, canvas) => (best === undefined || canvas.width * canvas.height > best.width * best.height ? canvas : best),
      undefined,
    );
    if (largest === undefined || largest.width === 0 || largest.height === 0) {
      return false;
    }
    const context = largest.getContext('2d');
    if (context === null) {
      return false;
    }
    const pixels = new Uint32Array(context.getImageData(0, 0, largest.width, largest.height).data.buffer);
    const backgroundColor = pixels[0];
    return pixels.some((color) => color !== backgroundColor);
  });
}

test('a hidden chart holds no canvas memory, also after bars and a resize', async ({ page }) => {
  await openThreeTabs(page);
  await expectChartsDrawn(page, 1);
  await chartTab(page, 'GBPUSD').click();
  await expectChartsDrawn(page, 1);
  await waitForEmptyHiddenCanvases(page);

  await pushEvent(page, 'bar-update', {
    chartId: EURUSD_CHART_ID,
    symbol: 'EURUSD',
    timeframe: 'M5',
    candle: { ...eurusdFormingBar, close: '1.0853' },
  });
  await pushEvent(page, 'bar-update', {
    chartId: EURUSD_CHART_ID,
    symbol: 'EURUSD',
    timeframe: 'M5',
    candle: { ...eurusdFormingBar, timeMs: eurusdFormingBar.timeMs + STUB_M5_INTERVAL_MS, close: '1.0854' },
  });
  const viewport = page.viewportSize();
  if (viewport === null) {
    throw new Error('the page has no viewport size');
  }
  await page.setViewportSize({ width: viewport.width - NARROWER_BY_PX, height: viewport.height - LOWER_BY_PX });
  await waitForPaint(page);
  await waitForPaint(page);
  await waitForPaint(page);

  await waitForEmptyHiddenCanvases(page);
});

test('a chart returns from a hidden tab at its full size and painted', async ({ page }) => {
  await openThreeTabs(page);
  await expectChartsDrawn(page, 1);
  const visibleSizes = await hostCanvasSizes(page, true);
  await chartTab(page, 'GBPUSD').click();
  await waitForEmptyHiddenCanvases(page);

  await chartTab(page, 'EURUSD').click();
  await expect.poll(() => hostCanvasSizes(page, true)).toEqual(visibleSizes);
  await expect.poll(() => largestVisibleCanvasHasManyColors(page)).toBe(true);
});
