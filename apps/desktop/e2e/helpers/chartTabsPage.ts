import { expect, type Locator, type Page } from '@playwright/test';
import { answerSymbolSearch, chooseSearchResult } from './panel';
import { type SavedGroupOptions, savedGroupOf, savedSelections } from './savedChartGroups';
import { brokerSymbolFixture, gotoWithStub, stubInvocations } from './tauriStub';

/** Group ids of the three saved chart tabs. */
export const EURUSD_GROUP_ID = 'group-eurusd';
export const GBPUSD_GROUP_ID = 'group-gbpusd';
export const USDJPY_GROUP_ID = 'group-usdjpy';

const EURUSD = 'EURUSD';
const GBPUSD = 'GBPUSD';
const USDJPY = 'USDJPY';
const NAS100 = 'NAS100';
const FIVE_MINUTES = 'M5';
const ONE_HOUR = 'H1';
const SINGLE_LAYOUT = 'single';
const TWO_PANE_LAYOUT = 'columns-1-1';
/** Chart ids of the saved EURUSD, GBPUSD and USDJPY tabs. */
export const EURUSD_CHART_ID = 'chart-eurusd';
export const GBPUSD_CHART_ID = 'chart-gbpusd';
export const USDJPY_FIRST_CHART_ID = 'chart-usdjpy-1';
export const USDJPY_SECOND_CHART_ID = 'chart-usdjpy-2';
const MANY_TAB_SYMBOL_PREFIX = 'PAIR';
const MANY_TAB_CHART_ID_PREFIX = 'chart-pair';
const MANY_TAB_GROUP_ID_PREFIX = 'group-pair';
const SEARCH_PLACEHOLDER = 'Search symbol — e.g. NAS100';

const BROKER_SYMBOLS = [
  brokerSymbolFixture(EURUSD, 'Euro / US Dollar'),
  brokerSymbolFixture(GBPUSD, 'British Pound / US Dollar'),
  brokerSymbolFixture(USDJPY, 'US Dollar / Japanese Yen'),
  brokerSymbolFixture(NAS100, 'US Tech 100'),
];

/** A reopened chart has no live window until the host offers one, so its snapshot has no candles. */
const EMPTY_HOST_RESPONSES = {
  responses: {
    get_market_snapshot: { complete: false as const, candles: [] },
  },
};

/** The chart tab list. */
export function tabList(page: Page): Locator {
  return page.getByRole('tablist', { name: 'Chart tabs' });
}

/** The labels of the tabs in bar order. */
export async function tabLabels(page: Page): Promise<string[]> {
  const labels = await tabList(page).getByRole('tab').allTextContents();
  return labels.map((label) => label.trim());
}

/** The tab labelled `label`. */
export function chartTab(page: Page, label: string): Locator {
  return tabList(page).getByRole('tab', { name: label, exact: true });
}

/** The close button beside the tab labelled `label`. */
export function closeTabButton(page: Page, label: string): Locator {
  return page.getByRole('button', { name: `Close ${label}`, exact: true });
}

function savedTabGroup(groupId: string, activeGroupId: string, options: SavedGroupOptions) {
  return { ...savedGroupOf(options), groupId, isActive: groupId === activeGroupId };
}

/** A chart setting override per `chartId\naccountKey\nsymbol` scope key. */
type ChartSettingOverrides = NonNullable<NonNullable<Parameters<typeof gotoWithStub>[1]>['chartSettingOverrides']>;

/**
 * Opens EURUSD on M5 as the tab on screen, GBPUSD on H1, and a two-chart USDJPY group. The broker
 * list also carries NAS100, the symbol the specs pick into a chart.
 */
export async function openThreeTabs(
  page: Page,
  options: { historyDelayMs?: number; emptyHost?: true; chartSettingOverrides?: ChartSettingOverrides } = {},
): Promise<void> {
  const { emptyHost, ...stubOptions } = options;
  await gotoWithStub(page, {
    ...stubOptions,
    ...(emptyHost === true ? EMPTY_HOST_RESPONSES : {}),
    chartGroups: [
      savedTabGroup(EURUSD_GROUP_ID, EURUSD_GROUP_ID, {
        layoutId: SINGLE_LAYOUT,
        charts: [{ chartId: EURUSD_CHART_ID, selections: savedSelections(EURUSD, FIVE_MINUTES) }],
        activeChartId: EURUSD_CHART_ID,
      }),
      savedTabGroup(GBPUSD_GROUP_ID, EURUSD_GROUP_ID, {
        layoutId: SINGLE_LAYOUT,
        charts: [{ chartId: GBPUSD_CHART_ID, selections: savedSelections(GBPUSD, ONE_HOUR) }],
        activeChartId: GBPUSD_CHART_ID,
      }),
      savedTabGroup(USDJPY_GROUP_ID, EURUSD_GROUP_ID, {
        layoutId: TWO_PANE_LAYOUT,
        charts: [
          { chartId: USDJPY_FIRST_CHART_ID, selections: savedSelections(USDJPY, FIVE_MINUTES) },
          { chartId: USDJPY_SECOND_CHART_ID, selections: savedSelections(USDJPY, ONE_HOUR) },
        ],
        activeChartId: USDJPY_FIRST_CHART_ID,
      }),
    ],
    brokerSymbols: BROKER_SYMBOLS,
  });
}

function brokerListing(symbol: string) {
  return brokerSymbolFixture(symbol, `${symbol} instrument`);
}

function manyTabSymbol(ordinal: number): string {
  return `${MANY_TAB_SYMBOL_PREFIX}${ordinal}`;
}

function manyTabGroupId(ordinal: number): string {
  return `${MANY_TAB_GROUP_ID_PREFIX}-${ordinal}`;
}

function manyTabGroup(ordinal: number, activeGroupId: string) {
  const chartId = `${MANY_TAB_CHART_ID_PREFIX}-${ordinal}`;
  return savedTabGroup(manyTabGroupId(ordinal), activeGroupId, {
    layoutId: SINGLE_LAYOUT,
    charts: [{ chartId, selections: savedSelections(manyTabSymbol(ordinal), FIVE_MINUTES) }],
    activeChartId: chartId,
  });
}

/**
 * Opens `count` one-chart tabs, one each on the listed symbols PAIR1 up to PAIR`count`, with the
 * last tab on screen. Returns the tab labels in bar order.
 */
export async function openManyTabs(page: Page, count: number): Promise<string[]> {
  if (count < 1) {
    throw new Error('openManyTabs needs at least one tab');
  }
  const ordinals = Array.from({ length: count }, (_, index) => index + 1);
  const symbols = ordinals.map(manyTabSymbol);
  await gotoWithStub(page, {
    chartGroups: ordinals.map((ordinal) => manyTabGroup(ordinal, manyTabGroupId(count))),
    brokerSymbols: symbols.map(brokerListing),
  });
  return symbols;
}

/** Answers the open search dialog for `symbol` and chooses its result. */
export async function pickInSearch(page: Page, symbol: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Search symbols' });
  const input = dialog.getByPlaceholder(SEARCH_PLACEHOLDER);
  // Saved charts search their symbols at startup, so the new query is one call past the present count.
  const previousSearchCalls = (await stubInvocations(page)).filter((entry) => entry.cmd === 'search_symbols').length;
  await answerSymbolSearch(page, input, symbol, [brokerListing(symbol)], previousSearchCalls + 1);
  await chooseSearchResult(dialog, symbol);
  // The fading window still sits under the pointer; moving on before it is gone would skip the next pointer-enter.
  await expect(dialog).toHaveCount(0);
}
