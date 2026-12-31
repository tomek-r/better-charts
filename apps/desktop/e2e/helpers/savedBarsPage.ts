import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { GBPUSD_CHART_ID, EURUSD_CHART_ID, EURUSD_GROUP_ID, chartTab, openThreeTabs, tabLabels } from './chartTabsPage';
import { savedGroupOf, savedSelections } from './savedChartGroups';
import { STUB_CACHED_BARS_KEY, brokerSymbolFixture, gotoWithStub, storedCachedBars } from './tauriStub';

export const LIVE_DELAY_MS = 1_500;

/** The status a chart shows while it displays its saved bars. */
export const SAVED_BARS_LABEL_TEXT = 'Saved bars. Loading live data…';

const ENTRY_KEY_SEPARATOR = '\n';
const MILLISECONDS_PER_SECOND = 1_000;
const PRICE_RAISE = 0.01;
const PRICE_DECIMALS = 4;
const GBPUSD_TAB_INDEX = 1;

export interface SavedBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface StoredBar {
  timeMs: number;
  open: string;
  high: string;
  low: string;
  close: string;
  tickVolume: number;
  spread: number;
  realVolume: number;
}

export interface CachedBars {
  symbol: string;
  interval: string;
  bars: unknown;
}

/** Where one chart's saved bars sit: the whole record the page keeps them in, and its entry inside it. */
interface SavedBarsRecord {
  record: Record<string, CachedBars>;
  entryKey: string;
  entry: CachedBars;
}

/** The status shown while a chart displays its saved bars. */
export function savedBarsLabel(page: Page): Locator {
  return page.getByText(SAVED_BARS_LABEL_TEXT, { exact: true });
}

/** Waits until the opened chart shows its live bars in place of the saved-bars label. */
async function waitForLiveBars(page: Page): Promise<void> {
  await expect(savedBarsLabel(page)).toBeHidden();
  await expect.poll(async () => (await shownBars(page)).length).toBeGreaterThan(0);
}

/** Opens the three tabs on an empty host with a late live window, until EURUSD shows its live bars. */
export async function openLiveTabs(page: Page): Promise<void> {
  await openThreeTabs(page, { emptyHost: true, historyDelayMs: LIVE_DELAY_MS });
  await waitForLiveBars(page);
}

/** Clicks the GBPUSD tab and waits until its bars are saved, which also saves the EURUSD bars. */
export async function leaveForGbpUsd(page: Page): Promise<void> {
  const labels = await tabLabels(page);
  await chartTab(page, labels[GBPUSD_TAB_INDEX]).click();
  await expect.poll(() => savedEntry(page, GBPUSD_CHART_ID)).toBeTruthy();
}

const EVICTION_CHART_IDS = Array.from({ length: 8 }, (_, index) => `chart-evict-${index + 1}`);
const EVICTION_GROUP_ID = 'group-evict';
const EVICTION_BROKER_SYMBOLS = [
  brokerSymbolFixture('EURUSD', 'Euro / US Dollar'),
  brokerSymbolFixture('GBPUSD', 'British Pound / US Dollar'),
  brokerSymbolFixture('NAS100', 'US Tech 100'),
];

/**
 * Opens EURUSD on M5 plus an eight-pane GBPUSD tab so switching to GBPUSD evicts EURUSD past the
 * eight-chart live cap, forcing a return to EURUSD to reopen from saved bars.
 */
export async function openLiveTabsWithEviction(page: Page): Promise<void> {
  await gotoWithStub(page, {
    historyDelayMs: LIVE_DELAY_MS,
    responses: { get_market_snapshot: { complete: false as const, candles: [] } },
    chartGroups: [
      {
        ...savedGroupOf({
          layoutId: 'single',
          charts: [{ chartId: EURUSD_CHART_ID, selections: savedSelections('EURUSD', 'M5') }],
          activeChartId: EURUSD_CHART_ID,
        }),
        groupId: EURUSD_GROUP_ID,
        isActive: true,
      },
      {
        ...savedGroupOf({
          layoutId: 'rows-4-4',
          charts: EVICTION_CHART_IDS.map((chartId) => ({ chartId, selections: savedSelections('GBPUSD', 'H1') })),
          activeChartId: EVICTION_CHART_IDS[0],
        }),
        groupId: EVICTION_GROUP_ID,
        isActive: false,
      },
    ],
    brokerSymbols: EVICTION_BROKER_SYMBOLS,
  });
  await waitForLiveBars(page);
}

/** Switches to the eight-pane GBPUSD tab, evicting EURUSD from the live cache and saving its bars. */
export async function leaveAndEvictEurUsd(page: Page): Promise<void> {
  const labels = await tabLabels(page);
  await chartTab(page, labels[GBPUSD_TAB_INDEX]).click();
  await expect.poll(() => savedEntry(page, EVICTION_CHART_IDS[0])).toBeTruthy();
}

/** Waits until the page's only live chart is there to be read, as it is not at once after a reload. */
export async function waitForLiveChart(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __chartTests?: unknown[] }).__chartTests?.length === 1);
}

/** The time and prices of the bars the only live chart shows. */
export async function shownBars(page: Page): Promise<SavedBar[]> {
  return page.evaluate(() => {
    const charts = (window as unknown as { __chartTests?: { data(): SavedBar[] }[] }).__chartTests;
    const [onlyChart] = charts ?? [];
    if (onlyChart === undefined || charts?.length !== 1) {
      throw new Error(`Expected one live chart, found ${charts?.length ?? 0}`);
    }
    return onlyChart.data().map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));
  });
}

/** The bars a chart draws for its stored `entry`, which holds millisecond times and decimal text prices. */
export function drawnBars(entry: CachedBars): SavedBar[] {
  return (entry.bars as StoredBar[]).map(drawnBar);
}

function drawnBar(stored: StoredBar): SavedBar {
  return {
    time: stored.timeMs / MILLISECONDS_PER_SECOND,
    open: Number(stored.open),
    high: Number(stored.high),
    low: Number(stored.low),
    close: Number(stored.close),
  };
}

// Stored prices are four-decimal text, so raising a price keeps that shape.
function raisedPrice(price: string): string {
  return (Number(price) + PRICE_RAISE).toFixed(PRICE_DECIMALS);
}

/** A stored bar with the close and high both raised by 0.0100 as four-decimal text. */
export function raisedClose(bar: StoredBar): StoredBar {
  return { ...bar, high: raisedPrice(bar.high), close: raisedPrice(bar.close) };
}

/** The saved bars of `chartId` and the record they live in, if the page holds them. */
async function savedRecordOf(page: Page, chartId: string): Promise<SavedBarsRecord | undefined> {
  const record: Record<string, CachedBars> = await storedCachedBars(page);
  for (const [entryKey, entry] of Object.entries(record)) {
    if (entryKey.startsWith(`${chartId}${ENTRY_KEY_SEPARATOR}`)) {
      return { record, entryKey, entry };
    }
  }
  return undefined;
}

/** The bars the page has saved for `chartId`, if any. */
export async function savedEntry(page: Page, chartId: string): Promise<CachedBars | undefined> {
  return (await savedRecordOf(page, chartId))?.entry;
}

/** Replaces the saved bars of `chartId` inside the one session storage record the page keeps them in. */
export async function editSavedBars(
  page: Page,
  chartId: string,
  change: (entry: CachedBars) => CachedBars,
): Promise<void> {
  const saved = await savedRecordOf(page, chartId);
  if (saved === undefined) {
    throw new Error(`No saved bars for ${chartId}`);
  }
  const record = { ...saved.record, [saved.entryKey]: change(saved.entry) };
  await page.evaluate(
    ({ storageKey, replacement }) => {
      sessionStorage.setItem(storageKey, JSON.stringify(replacement));
    },
    { storageKey: STUB_CACHED_BARS_KEY, replacement: record },
  );
}
