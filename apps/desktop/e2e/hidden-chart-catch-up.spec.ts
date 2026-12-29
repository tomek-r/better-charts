import { expect, test } from '@playwright/test';
import { EURUSD_CHART_ID, chartTab, openThreeTabs } from './helpers/chartTabsPage';
import { expectChartsDrawn } from './helpers/chartGridPage';
import { STUB_M5_INTERVAL_MS, eurusdFormingBar, pushEvent } from './helpers/tauriStub';

test('a chart on a hidden tab catches up when its tab returns', async ({ page }) => {
  await openThreeTabs(page);
  await expectChartsDrawn(page, 1);
  await chartTab(page, 'GBPUSD').click();
  await expectChartsDrawn(page, 1);

  const nextBarTimeMs = eurusdFormingBar.timeMs + STUB_M5_INTERVAL_MS;
  const candles = [
    { ...eurusdFormingBar, close: '1.0853' },
    { ...eurusdFormingBar, close: '1.0856' },
    { ...eurusdFormingBar, timeMs: nextBarTimeMs, open: '1.0856', high: '1.0859', low: '1.0855', close: '1.0857' },
    {
      ...eurusdFormingBar,
      timeMs: nextBarTimeMs + STUB_M5_INTERVAL_MS,
      open: '1.0857',
      high: '1.0858',
      low: '1.0853',
      close: '1.0855',
    },
  ];
  for (const candle of candles) {
    await pushEvent(page, 'bar-update', { chartId: EURUSD_CHART_ID, symbol: 'EURUSD', timeframe: 'M5', candle });
  }

  await chartTab(page, 'EURUSD').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const windowWithTests = window as unknown as {
          __chartTests: readonly { data(): readonly { close: number }[] }[];
        };
        return windowWithTests.__chartTests[0]
          .data()
          .slice(-3)
          .map((bar) => bar.close);
      }),
    )
    .toEqual([1.0856, 1.0857, 1.0855]);
});
