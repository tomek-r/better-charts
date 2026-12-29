import { expect, test, type Page } from '@playwright/test';
import { EURUSD_CHART_ID, chartTab, openThreeTabs } from './helpers/chartTabsPage';
import { expectChartsDrawn } from './helpers/chartGridPage';
import { clearPriceAxisPaints, recordPriceAxisText } from './helpers/canvasText';
import { countdownTexts } from './helpers/tickChartPage';
import { STUB_M5_INTERVAL_MS, STUB_NOW, eurusdFormingBar, eurusdQuote, pushEvent } from './helpers/tauriStub';

const MILLIS_PER_SECOND = 1_000;
const SECONDS_PER_MINUTE = 60;
/** The forming M5 bar opens at STUB_NOW, so a quote a minute in leaves four minutes of it. */
const QUOTE_INTO_BAR_MS = 60 * MILLIS_PER_SECOND;
/** The broker clock only runs after a second, newer quote of the same symbol. */
const CLOCK_START_OFFSETS_MS = [58 * MILLIS_PER_SECOND, 59 * MILLIS_PER_SECOND];
/** The tab stays hidden this long after the quote at one minute, which the countdown must count too. */
const HIDDEN_WAIT_MS = 3 * MILLIS_PER_SECOND;
const REMAINING_AT_HIDDEN_QUOTE_S = (STUB_M5_INTERVAL_MS - QUOTE_INTO_BAR_MS) / MILLIS_PER_SECOND;
/** What the highest countdown shows once the tab returns: those four minutes less the hidden wait. */
const HIGHEST_COUNTDOWN_MAX_S = REMAINING_AT_HIDDEN_QUOTE_S - HIDDEN_WAIT_MS / MILLIS_PER_SECOND;
/** How far a slow paint may trail it, which still tells the clock ran while the tab was hidden. */
const PAINT_LAG_S = 17;
const HIGHEST_COUNTDOWN_MIN_S = HIGHEST_COUNTDOWN_MAX_S - PAINT_LAG_S;

/** The seconds an 'mm:ss' countdown text shows. */
const countdownSeconds = (text: string): number => {
  const [minutes = '0', seconds = '0'] = text.split(':');
  return Number(minutes) * SECONDS_PER_MINUTE + Number(seconds);
};

/**
 * The highest countdown the price axis painted since the last clear, or 0 while it painted none. A countdown only
 * falls, so the highest one is the first painted, and a stale first frame after the tab returns fails the test.
 */
const highestCountdownSeconds = async (page: Page): Promise<number> => {
  const painted = (await countdownTexts(page)).map(countdownSeconds);
  return painted.length ? Math.max(...painted) : 0;
};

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

test('the countdown keeps the broker clock while its tab is hidden', async ({ page }) => {
  await recordPriceAxisText(page);
  await openThreeTabs(page);
  await expectChartsDrawn(page, 1);

  await pushEvent(page, 'bar-update', {
    chartId: EURUSD_CHART_ID,
    symbol: 'EURUSD',
    timeframe: 'M5',
    candle: eurusdFormingBar,
  });
  for (const offsetMs of CLOCK_START_OFFSETS_MS) {
    await pushEvent(page, 'quote-update', eurusdQuote(STUB_NOW + offsetMs));
  }

  await chartTab(page, 'GBPUSD').click();
  await expectChartsDrawn(page, 1);
  await pushEvent(page, 'quote-update', eurusdQuote(STUB_NOW + QUOTE_INTO_BAR_MS));
  await page.waitForTimeout(HIDDEN_WAIT_MS);
  await clearPriceAxisPaints(page);

  await chartTab(page, 'EURUSD').click();

  let highestSeconds = 0;
  await expect
    .poll(async () => {
      highestSeconds = await highestCountdownSeconds(page);
      return highestSeconds;
    })
    .toBeGreaterThan(0);

  expect(highestSeconds).toBeLessThanOrEqual(HIGHEST_COUNTDOWN_MAX_S);
  expect(highestSeconds).toBeGreaterThanOrEqual(HIGHEST_COUNTDOWN_MIN_S);
});
