import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import {
  EURUSD_CHART_ID,
  GBPUSD_CHART_ID,
  USDJPY_FIRST_CHART_ID,
  USDJPY_SECOND_CHART_ID,
  chartTab,
  closeTabButton,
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
  leaveForGbpUsd,
  openLiveTabs,
  raisedClose,
  savedBarsLabel,
  savedEntry,
  shownBars,
} from './helpers/savedBarsPage';
import { stubInvocations } from './helpers/tauriStub';

const EURUSD_SYMBOL = 'EURUSD';
const GBPUSD_SYMBOL = 'GBPUSD';
const EURUSD_INTERVAL = 'M5';
const OTHER_INTERVAL = 'H1';
const FEWER_BARS_DIVISOR = 2;
const EURUSD_TAB_INDEX = 0;
const USDJPY_TAB_INDEX = 2;
const SAVE_BARS_COMMAND = 'save_cached_bars';
const LABEL_SEEN_FLAG = 'savedBarsLabelSeen';

/** One test case: what it is called and how it changes a chart's saved bars. */
interface StoredBarsChange {
  title: string;
  change: (entry: CachedBars) => CachedBars;
}

/** What the label watch needs to know: the text to look for and where to record having seen it. */
interface LabelWatch {
  labelText: string;
  flag: string;
}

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

/** The saved bars of `chartId`, once the page has stored them. */
async function landedSavedEntry(page: Page, chartId: string): Promise<CachedBars> {
  await expect.poll(() => savedEntry(page, chartId)).toBeTruthy();
  const entry = await savedEntry(page, chartId);
  if (entry === undefined) {
    throw new Error(`No saved bars for ${chartId}`);
  }
  return entry;
}

/** Whether the page holds no saved bars for any of `chartIds`. */
async function savedEntriesMissing(page: Page, chartIds: string[]): Promise<boolean> {
  const entries = await Promise.all(chartIds.map((chartId) => savedEntry(page, chartId)));
  return entries.every((entry) => entry === undefined);
}

function chartIdOf(commandArgs: unknown): unknown {
  if (typeof commandArgs !== 'object' || commandArgs === null) {
    return undefined;
  }
  return (commandArgs as Record<string, unknown>).chartId;
}

/** How often the page has asked the backend to save the bars of `chartId`. */
async function saveCount(page: Page, chartId: string): Promise<number> {
  const invocations = await stubInvocations(page);
  return invocations.filter(({ cmd, args }) => cmd === SAVE_BARS_COMMAND && chartIdOf(args) === chartId).length;
}

/** Shows the chart of the tab at `tabIndex`. */
async function showTab(page: Page, tabIndex: number): Promise<void> {
  const labels = await tabLabels(page);
  await chartTab(page, labels[tabIndex]).click();
}

/** Checks the chart shows the saved bars under the label, then the live bars once the label is gone. */
async function expectSavedBarsThenLive(page: Page, saved: CachedBars, liveBars: SavedBar[]): Promise<void> {
  await expect(savedBarsLabel(page)).toBeVisible();
  await expect(page.locator('.chart-legend')).toContainText(newestSavedClose(saved));
  await expect.poll(() => shownBars(page)).toEqual(drawnBars(saved));
  await expect(page.getByLabel('Market chart')).toBeVisible();
  await expect(savedBarsLabel(page)).toBeHidden();
  await expect.poll(() => shownBars(page)).toEqual(liveBars);
}

/** The close of the newest saved bar, in the decimal text it was saved with. */
function newestSavedClose(saved: CachedBars): string {
  const newest = storedBarsOf(saved).at(-1);
  if (newest === undefined) {
    throw new Error('The saved bars hold no bar');
  }
  return newest.close;
}

/** Records in the page whether the saved bars label ever entered its document, across reloads. */
function watchSavedBarsLabel({ labelText, flag }: LabelWatch): void {
  const scope = window as unknown as Record<string, unknown>;
  const scan = (): void => {
    if (scope[flag] === true) {
      return;
    }
    scope[flag] = (document.body?.textContent ?? '').includes(labelText);
  };
  new MutationObserver(scan).observe(document, { childList: true, subtree: true, characterData: true });
  scan();
}

/** Whether the page's document has held the saved bars label since it loaded. */
async function savedBarsLabelSeen(page: Page): Promise<boolean> {
  return page.evaluate((flag) => (window as unknown as Record<string, unknown>)[flag] === true, LABEL_SEEN_FLAG);
}

const SAVED_BARS_CHANGES: StoredBarsChange[] = [
  { title: 'shows the raised saved bars until the live bars land', change: raiseCloses },
  { title: 'shows the raised saved bars of half the bars until the live bars land', change: fewerRaisedBars },
];

const INVALID_STORED_BARS: StoredBarsChange[] = [
  {
    title: 'ignores saved bars of another interval',
    change: (entry) => ({ ...entry, interval: OTHER_INTERVAL }),
  },
  {
    title: 'ignores saved text instead of bars',
    change: (entry) => ({ ...entry, bars: 'stored text' }),
  },
  {
    title: 'ignores a saved object instead of bars',
    change: (entry) => ({ ...entry, bars: {} }),
  },
  {
    title: 'ignores saved bars without prices',
    change: (entry) => ({ ...entry, bars: storedBarsOf(entry).map(({ timeMs }) => ({ timeMs })) }),
  },
];

test('saves the bars once a window lands', async ({ page }) => {
  await openLiveTabs(page);
  const saved = await landedSavedEntry(page, EURUSD_CHART_ID);
  expect(saved.symbol).toBe(EURUSD_SYMBOL);
  expect(saved.interval).toBe(EURUSD_INTERVAL);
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
  await showTab(page, USDJPY_TAB_INDEX);
  for (const chartId of usdjpyChartIds) {
    await landedSavedEntry(page, chartId);
  }
  const labels = await tabLabels(page);
  await closeTabButton(page, labels[USDJPY_TAB_INDEX]).click();
  await expect.poll(() => savedEntriesMissing(page, usdjpyChartIds)).toBe(true);
});

for (const savedChange of SAVED_BARS_CHANGES) {
  test(savedChange.title, async ({ page }) => {
    await openLiveTabs(page);
    const liveBars = await shownBars(page);
    await leaveForGbpUsd(page);
    await editSavedBars(page, EURUSD_CHART_ID, savedChange.change);
    const saved = await landedSavedEntry(page, EURUSD_CHART_ID);
    await showTab(page, EURUSD_TAB_INDEX);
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
    await page.addInitScript(watchSavedBarsLabel, { labelText: SAVED_BARS_LABEL_TEXT, flag: LABEL_SEEN_FLAG });
    await openLiveTabs(page);
    const liveBars = await shownBars(page);
    await editSavedBars(page, EURUSD_CHART_ID, invalid.change);
    await page.reload();
    await expect.poll(() => shownBars(page)).toEqual(liveBars);
    expect(await savedBarsLabelSeen(page)).toBe(false);
  });
}

test('stores the GBPUSD chart under its own symbol when the host serves EURUSD everywhere', async ({ page }) => {
  await openThreeTabs(page);
  await leaveForGbpUsd(page);
  const saved = await landedSavedEntry(page, GBPUSD_CHART_ID);
  expect(saved.symbol).toBe(GBPUSD_SYMBOL);
});
