import { expect, test, type Page } from '@playwright/test';
import {
  EURUSD_CHART_ID,
  GBPUSD_CHART_ID,
  USDJPY_FIRST_CHART_ID,
  USDJPY_SECOND_CHART_ID,
  chartTab,
  closeTab,
  openThreeTabs,
  tabLabels,
} from './helpers/chartTabsPage';
import {
  type CachedBars,
  SAVED_BARS_LABEL_TEXT,
  type SavedBar,
  type StoredBar,
  drawnBars,
  editSavedBars,
  leaveAndEvictEurUsd,
  leaveForGbpUsd,
  openLiveTabs,
  openLiveTabsWithEviction,
  raisedClose,
  savedBarsLabel,
  savedEntry,
  shownBars,
  waitForLiveChart,
} from './helpers/savedBarsPage';
import { stubInvocations } from './helpers/tauriStub';

const FEWER_BARS_DIVISOR = 2;
const EURUSD_TAB_INDEX = 0;
const USDJPY_TAB_INDEX = 2;

type StoredBarsChange = { title: string; change: (entry: CachedBars) => CachedBars };

function storedBarsOf(entry: CachedBars): StoredBar[] {
  return entry.bars as StoredBar[];
}

function raiseCloses(entry: CachedBars): CachedBars {
  return { ...entry, bars: storedBarsOf(entry).map(raisedClose) };
}

function fewerRaisedBars(entry: CachedBars): CachedBars {
  const bars = storedBarsOf(entry);
  const kept = bars.slice(0, Math.floor(bars.length / FEWER_BARS_DIVISOR));
  return { ...entry, bars: kept.map(raisedClose) };
}

async function landedSavedEntry(page: Page, chartId: string): Promise<CachedBars> {
  await expect.poll(() => savedEntry(page, chartId)).toBeTruthy();
  const entry = await savedEntry(page, chartId);
  if (entry === undefined) {
    throw new Error(`No saved bars for ${chartId}`);
  }
  return entry;
}

async function saveCount(page: Page, chartId: string): Promise<number> {
  const invocations = await stubInvocations(page);
  return invocations.filter(({ cmd, args }) => cmd === 'save_cached_bars' && args.chartId === chartId).length;
}

async function expectSavedBarsThenLive(page: Page, saved: CachedBars, liveBars: SavedBar[]): Promise<void> {
  await expect(savedBarsLabel(page)).toBeVisible();
  const newest = storedBarsOf(saved).at(-1);
  if (newest === undefined) {
    throw new Error('The saved bars hold no bar');
  }
  await expect(page.locator('.chart-pane .chart-legend')).toContainText(newest.close);
  await expect.poll(() => shownBars(page)).toEqual(drawnBars(saved));
  await expect(page.getByLabel('Market chart')).toBeVisible();
  await expect(savedBarsLabel(page)).toBeHidden();
  await expect.poll(() => shownBars(page)).toEqual(liveBars);
}

function watchSavedBarsLabel(labelText: string): void {
  const scope = window as unknown as Record<string, unknown>;
  const scan = (): void => {
    scope.savedLabelSeen = scope.savedLabelSeen === true || (document.body?.textContent ?? '').includes(labelText);
  };
  new MutationObserver(scan).observe(document, { childList: true, subtree: true, characterData: true });
  scan();
}

const SAVED_BARS_CHANGES: StoredBarsChange[] = [
  { title: 'shows the raised saved bars until the live bars land', change: raiseCloses },
  { title: 'shows the raised saved bars of half the bars until the live bars land', change: fewerRaisedBars },
];

const INVALID_STORED_BARS: StoredBarsChange[] = [
  { title: 'ignores saved bars of another interval', change: (entry) => ({ ...entry, interval: 'H1' }) },
  { title: 'ignores saved text instead of bars', change: (entry) => ({ ...entry, bars: 'stored text' }) },
  { title: 'ignores a saved object instead of bars', change: (entry) => ({ ...entry, bars: {} }) },
  {
    title: 'ignores saved bars without prices',
    change: (entry) => ({ ...entry, bars: storedBarsOf(entry).map(({ timeMs }) => ({ timeMs })) }),
  },
];

test('saves the bars once a window lands', async ({ page }) => {
  await openLiveTabs(page);
  const saved = await landedSavedEntry(page, EURUSD_CHART_ID);
  expect(saved.symbol).toBe('EURUSD');
  expect(saved.interval).toBe('M5');
  expect(drawnBars(saved)).toEqual(await shownBars(page));
});

test('saves the bars again when the tab is left', async ({ page }) => {
  await openLiveTabs(page);
  const savesBefore = await saveCount(page, EURUSD_CHART_ID);
  await leaveForGbpUsd(page);
  await expect.poll(() => saveCount(page, EURUSD_CHART_ID)).toBeGreaterThan(savesBefore);
});

test('removes the saved bars of a closed tab', async ({ page }) => {
  await openLiveTabs(page);
  const usdjpyChartIds = [USDJPY_FIRST_CHART_ID, USDJPY_SECOND_CHART_ID];
  const labels = await tabLabels(page);
  await chartTab(page, labels[USDJPY_TAB_INDEX]).click();
  await Promise.all(usdjpyChartIds.map((chartId) => landedSavedEntry(page, chartId)));
  await closeTab(page, labels[USDJPY_TAB_INDEX]);
  for (const chartId of usdjpyChartIds) {
    await expect.poll(() => savedEntry(page, chartId)).toBeUndefined();
  }
});

for (const savedChange of SAVED_BARS_CHANGES) {
  test(savedChange.title, async ({ page }) => {
    await openLiveTabsWithEviction(page);
    const liveBars = await shownBars(page);
    await leaveAndEvictEurUsd(page);
    await editSavedBars(page, EURUSD_CHART_ID, savedChange.change);
    const saved = await landedSavedEntry(page, EURUSD_CHART_ID);
    const labels = await tabLabels(page);
    await chartTab(page, labels[EURUSD_TAB_INDEX]).click();
    await expectSavedBarsThenLive(page, saved, liveBars);
  });
}

test('shows the raised saved bars after a reload until the live bars land', async ({ page }) => {
  await openLiveTabs(page);
  const liveBars = await shownBars(page);
  await editSavedBars(page, EURUSD_CHART_ID, raiseCloses);
  const saved = await landedSavedEntry(page, EURUSD_CHART_ID);
  await page.reload();
  await expectSavedBarsThenLive(page, saved, liveBars);
});

for (const invalid of INVALID_STORED_BARS) {
  test(invalid.title, async ({ page }) => {
    await page.addInitScript(watchSavedBarsLabel, SAVED_BARS_LABEL_TEXT);
    await openLiveTabs(page);
    const liveBars = await shownBars(page);
    await editSavedBars(page, EURUSD_CHART_ID, invalid.change);
    await page.reload();
    await waitForLiveChart(page);
    await expect.poll(() => shownBars(page)).toEqual(liveBars);
    expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).savedLabelSeen === true)).toBe(
      false,
    );
  });
}

test('stores the GBPUSD chart under its own symbol when the host serves EURUSD everywhere', async ({ page }) => {
  await openThreeTabs(page);
  await leaveForGbpUsd(page);
  const saved = await landedSavedEntry(page, GBPUSD_CHART_ID);
  expect(saved.symbol).toBe('GBPUSD');
});

test('switching back to a tab with saved bars never flashes the loading screen or New chart label', async ({
  page,
}) => {
  await openLiveTabsWithEviction(page);
  const liveBars = await shownBars(page);
  await leaveAndEvictEurUsd(page);
  // Wait for the evicted tab's loading screen exit animation to finish before observing the switch back to EURUSD.
  await expect(page.locator('.bridge-awaiting-screen')).toHaveCount(0);
  await page.evaluate(() => {
    const scope = window as unknown as Record<string, unknown>;
    scope.loadingScreenSeen = false;
    scope.waitingSectionSeen = false;
    scope.newChartTabSeen = false;
    const scan = (): void => {
      if (document.querySelector('.bridge-awaiting-screen') !== null) {
        scope.loadingScreenSeen = true;
      }
      if (document.querySelector('.chart-section-waiting') !== null) {
        scope.waitingSectionSeen = true;
      }
      const labels = Array.from(document.querySelectorAll('[role="tab"]'), (tab) => (tab.textContent ?? '').trim());
      if (labels.includes('New chart')) {
        scope.newChartTabSeen = true;
      }
    };
    new MutationObserver(scan).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
    scan();
  });
  const labels = await tabLabels(page);
  await chartTab(page, labels[EURUSD_TAB_INDEX]).click();
  await expect(savedBarsLabel(page)).toBeVisible();
  await expect(savedBarsLabel(page)).toBeHidden();
  await expect.poll(() => shownBars(page)).toEqual(liveBars);
  const seen = await page.evaluate(() => {
    const scope = window as unknown as Record<string, unknown>;
    return {
      loadingScreenSeen: scope.loadingScreenSeen === true,
      waitingSectionSeen: scope.waitingSectionSeen === true,
      newChartTabSeen: scope.newChartTabSeen === true,
    };
  });
  expect(seen).toEqual({ loadingScreenSeen: false, waitingSectionSeen: false, newChartTabSeen: false });
});
