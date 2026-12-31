import { expect, type Locator, type Page } from '@playwright/test';
import { expectChartsDrawn } from './chartGridPage';
import { answerSymbolSearch, chooseSearchResult } from './panel';
import { type SavedGroupOptions, savedGroupOf, savedSelections } from './savedChartGroups';
import { brokerSymbolFixture, gotoWithStub, stubInvocations, type TauriStubOptions } from './tauriStub';

export const EURUSD_GROUP_ID = 'group-eurusd';
export const GBPUSD_GROUP_ID = 'group-gbpusd';
export const USDJPY_GROUP_ID = 'group-usdjpy';
export const EURUSD_CHART_ID = 'chart-eurusd';
export const GBPUSD_CHART_ID = 'chart-gbpusd';
export const USDJPY_FIRST_CHART_ID = 'chart-usdjpy-1';
export const USDJPY_SECOND_CHART_ID = 'chart-usdjpy-2';

/** The label of the two-chart USDJPY tab `openThreeTabs` opens. */
export const TWO_CHART_USDJPY_LABEL = 'USDJPY · 2';

/** The labels of the tabs `openThreeTabs` opens, in bar order. */
export const THREE_TAB_LABELS = ['EURUSD', 'GBPUSD', TWO_CHART_USDJPY_LABEL];

const BROKER_SYMBOLS = [
  brokerSymbolFixture('EURUSD', 'Euro / US Dollar'),
  brokerSymbolFixture('GBPUSD', 'British Pound / US Dollar'),
  brokerSymbolFixture('USDJPY', 'US Dollar / Japanese Yen'),
  brokerSymbolFixture('NAS100', 'US Tech 100'),
];

/** A reopened chart has no live window until the host offers one, so its snapshot has no candles. */
const EMPTY_HOST_RESPONSES = { responses: { get_market_snapshot: { complete: false as const, candles: [] } } };

export function tabList(page: Page): Locator {
  return page.getByRole('tablist', { name: 'Chart tabs' });
}

/** The labels of the tabs in bar order. */
export async function tabLabels(page: Page): Promise<string[]> {
  return (await tabList(page).getByRole('tab').allTextContents()).map((label) => label.trim());
}

/** Waits until the bar shows exactly `labels`, in bar order. */
export async function expectTabLabels(page: Page, labels: readonly string[]): Promise<void> {
  await expect.poll(() => tabLabels(page)).toEqual(labels);
}

export function chartTab(page: Page, label: string): Locator {
  return tabList(page).getByRole('tab', { name: label, exact: true });
}

export function closeTabButton(page: Page, label: string): Locator {
  return page.getByRole('button', { name: `Close ${label}`, exact: true });
}

export function closeTabDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: 'Close tab', exact: true });
}

/** Closes a tab the way a user does, answering the question it asks. */
export async function closeTab(page: Page, label: string): Promise<void> {
  await closeTabButton(page, label).first().click();
  await closeTabDialog(page).getByRole('button', { name: 'Close tab' }).click();
}

/** The group `groupId`, active when it is the one the spec puts on screen. */
function savedTabGroup(groupId: string, activeGroupId: string, options: SavedGroupOptions) {
  return { ...savedGroupOf(options), groupId, isActive: groupId === activeGroupId };
}

/** The single-chart layout of a tab whose one chart shows `symbol` on `timeframe`. */
function singleChartTab(chartId: string, symbol: string, timeframe: string): SavedGroupOptions {
  return {
    layoutId: 'single',
    charts: [{ chartId, selections: savedSelections(symbol, timeframe) }],
    activeChartId: chartId,
  };
}

/**
 * Opens EURUSD on M5 as the tab on screen, GBPUSD on H1, and a two-chart USDJPY group. The broker
 * list also carries NAS100, the symbol the specs pick into a chart.
 */
export async function openThreeTabs(
  page: Page,
  options: Pick<TauriStubOptions, 'historyDelayMs' | 'chartSettingOverrides'> & { emptyHost?: true } = {},
): Promise<void> {
  const { emptyHost, ...stubOptions } = options;
  await gotoWithStub(page, {
    ...stubOptions,
    ...(emptyHost === true ? EMPTY_HOST_RESPONSES : {}),
    chartGroups: [
      savedTabGroup(EURUSD_GROUP_ID, EURUSD_GROUP_ID, singleChartTab(EURUSD_CHART_ID, 'EURUSD', 'M5')),
      savedTabGroup(GBPUSD_GROUP_ID, EURUSD_GROUP_ID, singleChartTab(GBPUSD_CHART_ID, 'GBPUSD', 'H1')),
      savedTabGroup(USDJPY_GROUP_ID, EURUSD_GROUP_ID, {
        layoutId: 'columns-1-1',
        charts: [
          { chartId: USDJPY_FIRST_CHART_ID, selections: savedSelections('USDJPY', 'M5') },
          { chartId: USDJPY_SECOND_CHART_ID, selections: savedSelections('USDJPY', 'H1') },
        ],
        activeChartId: USDJPY_FIRST_CHART_ID,
      }),
    ],
    brokerSymbols: BROKER_SYMBOLS,
  });
}

/** Opens the three tabs on the GBPUSD one, so the EURUSD chart sits hidden in its tab and only GBPUSD draws. */
export async function openThreeTabsShowingGbpUsd(page: Page): Promise<void> {
  await openThreeTabs(page);
  await expectChartsDrawn(page, 1);
  await chartTab(page, 'GBPUSD').click();
  await expectChartsDrawn(page, 1);
}

function brokerListing(symbol: string) {
  return brokerSymbolFixture(symbol, `${symbol} instrument`);
}

/** The group id, chart id and symbol of the `ordinal`-th PAIR tab. */
function pairTabOf(ordinal: number) {
  return { groupId: `group-pair-${ordinal}`, chartId: `chart-pair-${ordinal}`, symbol: `PAIR${ordinal}` };
}

/**
 * Opens `count` one-chart tabs, one each on the listed symbols PAIR1 up to PAIR`count`, with the
 * last tab on screen. Returns the tab labels in bar order.
 */
export async function openManyTabs(page: Page, count: number): Promise<string[]> {
  if (count < 1) {
    throw new Error('openManyTabs needs at least one tab');
  }
  const tabs = Array.from({ length: count }, (_, index) => pairTabOf(index + 1));
  const activeGroupId = pairTabOf(count).groupId;
  await gotoWithStub(page, {
    chartGroups: tabs.map((tab) =>
      savedTabGroup(tab.groupId, activeGroupId, singleChartTab(tab.chartId, tab.symbol, 'M5')),
    ),
    brokerSymbols: tabs.map((tab) => brokerListing(tab.symbol)),
  });
  return tabs.map((tab) => tab.symbol);
}

export async function pickInSearch(page: Page, symbol: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Search symbols' });
  const input = dialog.getByPlaceholder('Search symbol — e.g. NAS100');
  // Saved charts search their symbols at startup, so the new query is one call past the present count.
  const previousSearchCalls = (await stubInvocations(page)).filter((entry) => entry.cmd === 'search_symbols').length;
  await answerSymbolSearch(page, input, symbol, [brokerListing(symbol)], previousSearchCalls + 1);
  await chooseSearchResult(dialog, symbol);
  // The fading window still sits under the pointer; moving on before it is gone would skip the next pointer-enter.
  await expect(dialog).toHaveCount(0);
}
