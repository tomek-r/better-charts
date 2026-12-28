import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  EMA_CHART_SETTINGS,
  EMA_MIN_BARS_BEFORE_PANE,
  EMA_RANGE_FEED,
  SHORT_OPENING_BARS,
  barsBeforePane,
  openRangeChart,
  waitForAnimationFrames,
} from './helpers/rangeChart';
import { chooseInterval } from './helpers/tickChartPage';

/** How long the stub holds each history and tick answer, so the fill runs long enough to observe. */
const SLOW_HISTORY_DELAY_MS = 400;

/** What the page's watch has seen of the older-bars progress bar since `watchOlderBarsProgress`. */
interface OlderBarsProgressWatch {
  readonly values: number[];
  appeared: boolean;
}

/** The window slot the progress watch lives on, the way page code reads it back. */
type ProgressWatchWindow = Window & { __olderBarsProgressWatch?: OlderBarsProgressWatch };

/** The bar a tick-built chart shows while it fills the older bars its pane misses. */
const olderBarsProgress = (page: Page) => page.getByRole('progressbar', { name: 'Loading older bars' });

/** Watches the bar from now on, recording every value it shows and whether it ever appeared. */
async function watchOlderBarsProgress(page: Page): Promise<void> {
  await page.evaluate(() => {
    const watch: OlderBarsProgressWatch = { values: [], appeared: false };
    (window as unknown as ProgressWatchWindow).__olderBarsProgressWatch = watch;
    const containsBar = (node: Node): boolean =>
      node instanceof Element &&
      (node.matches('.older-bars-progress') || node.querySelector('.older-bars-progress') !== null);
    const record = () => {
      const bar = document.querySelector<HTMLElement>('.older-bars-progress');
      if (bar === null) {
        return;
      }
      watch.appeared = true;
      const raw = bar.getAttribute('aria-valuenow');
      if (raw === null) {
        return;
      }
      const value = Number(raw);
      if (watch.values.at(-1) !== value) {
        watch.values.push(value);
      }
    };
    const observer = new MutationObserver((records) => {
      for (const mutation of records) {
        for (const node of Array.from(mutation.addedNodes)) {
          if (containsBar(node)) {
            watch.appeared = true;
          }
        }
      }
      record();
    });
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['aria-valuenow'],
      childList: true,
      subtree: true,
    });
    record();
  });
}

/** What `watchOlderBarsProgress` has seen so far. */
function readProgressWatch(page: Page): Promise<OlderBarsProgressWatch> {
  return page.evaluate(() => {
    const watch = (window as unknown as ProgressWatchWindow).__olderBarsProgressWatch;
    return watch ?? { values: [], appeared: false };
  });
}

/** Opens the range chart on a slow fill and returns its older-bars bar once that bar is visible. */
async function openSlowRangeChart(page: Page): Promise<Locator> {
  await openRangeChart(page, EMA_RANGE_FEED, {
    openingBarsCap: SHORT_OPENING_BARS,
    chartSettingOverrides: EMA_CHART_SETTINGS,
    historyDelayMs: SLOW_HISTORY_DELAY_MS,
    beforePick: () => watchOlderBarsProgress(page),
  });
  const bar = olderBarsProgress(page);
  await expect(bar).toBeVisible({ timeout: 15_000 });
  return bar;
}

test('a slow fill shows the older-bars bar, which rises and never falls until the bars load', async ({ page }) => {
  const bar = await openSlowRangeChart(page);

  await expect(bar).toHaveCSS('top', '3px');
  await expect(bar).toHaveCSS('left', '8px');
  await expect(bar).toHaveCSS('right', '8px');
  await expect(bar).toHaveAttribute('aria-valuemin', '0');
  await expect(bar).toHaveAttribute('aria-valuemax', '100');
  await expect.poll(async () => (await readProgressWatch(page)).values.length, { timeout: 15_000 }).toBeGreaterThan(1);
  await expect(bar).toHaveCount(0, { timeout: 30_000 });

  const { values } = await readProgressWatch(page);
  expect(values.length).toBeGreaterThan(1);
  expect(values.every((value, index) => index === 0 || value >= values[index - 1])).toBe(true);
  expect(values[values.length - 1]).toBe(100);
});

test('an instant load never shows the older-bars bar', async ({ page }) => {
  await openRangeChart(page, EMA_RANGE_FEED, {
    openingBarsCap: SHORT_OPENING_BARS,
    chartSettingOverrides: EMA_CHART_SETTINGS,
    beforePick: () => watchOlderBarsProgress(page),
  });

  await expect.poll(() => barsBeforePane(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(EMA_MIN_BARS_BEFORE_PANE);
  await waitForAnimationFrames(page, 2);
  const watch = await readProgressWatch(page);
  expect(watch.appeared).toBe(false);
  expect(watch.values).toEqual([]);
  await expect(olderBarsProgress(page)).toHaveCount(0);
});

test('switching to 5 minutes mid-load removes the older-bars bar', async ({ page }) => {
  const bar = await openSlowRangeChart(page);

  await chooseInterval(page, '5 minutes');

  await expect(bar).toHaveCount(0);
  const { values } = await readProgressWatch(page);
  expect(values).not.toContain(100);
});
