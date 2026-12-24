import { expect, test } from '@playwright/test';
import { accountIdentityKey } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import type { ChartGroup, ChartSelection, ChartSync, SavedChart } from '../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../src/features/chart-groups/chartGroupsBackend';
import { evenLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { findChartLayout, type ChartLayout } from '../src/features/chart/layout/chartLayouts';
import type { ChartTabActions } from '../src/features/open-charts/chartTabActions';
import { openChartOfKey, type OpenChartsStore } from '../src/features/open-charts/openChartsStore';
import {
  createdChartId,
  createdGroupId,
  openWindow,
  refusingShows,
  settleSends,
  testChartSession,
  TWO_PANE_LAYOUT_ID,
  type OpenedWindow,
  type Sent,
} from './helpers/openChartsWindow';

/** The layout a one-chart tab draws. */
const SINGLE_LAYOUT_ID = 'single';

/** The account every chart of these tests shows. */
const ACCOUNT = { accountLogin: '7001', brokerServer: 'Demo-Server' };

/** The switches every tab these tests build has. */
const NO_SYNC: ChartSync = { symbol: false, interval: false, crosshair: false, time: false, dateRange: false };

/** The selection the first chart of the fixtures shows. */
const EURUSD_M5: ChartSelection = { symbol: 'EURUSD', timeframe: 'M5' };

/** The selection the second chart of the fixtures shows. */
const GBPUSD_M15: ChartSelection = { symbol: 'GBPUSD', timeframe: 'M15' };

/** A symbol none of the saved selections holds, as a fresh pick shows it. */
const USDJPY_H1: ChartSelection = { symbol: 'USDJPY', timeframe: 'H1' };

/** The key the fixture account's selections are saved under. */
function fixtureAccountKey(): string {
  const key = accountIdentityKey(ACCOUNT.accountLogin, ACCOUNT.brokerServer);
  if (key === undefined) {
    throw new Error('The fixture account has no identity key.');
  }
  return key;
}

const ACCOUNT_KEY = fixtureAccountKey();

/** The layout `layoutId` names. */
function layoutNamed(layoutId: string): ChartLayout {
  const layout = findChartLayout(layoutId);
  if (layout === undefined) {
    throw new Error(`No chart layout has the id "${layoutId}".`);
  }
  return layout;
}

/** A saved chart `chartId` showing `selection` for the fixture account. */
function savedChartOf(chartId: string, selection: ChartSelection): SavedChart {
  return { chartId, templateId: 'default', selections: new Map([[ACCOUNT_KEY, selection]]) };
}

/** A saved tab of `layoutId` holding `charts`, its active chart `activeChartId`. */
function tabOf(options: {
  readonly groupId: string;
  readonly layoutId: string;
  readonly charts: readonly SavedChart[];
  readonly activeChartId: string;
  readonly isActive: boolean;
}): ChartGroup {
  const layout = layoutNamed(options.layoutId);
  return {
    groupId: options.groupId,
    name: undefined,
    layout,
    sizes: evenLayoutSizes(layout),
    sync: NO_SYNC,
    activeChartId: options.activeChartId,
    isActive: options.isActive,
    charts: options.charts,
  };
}

/** One tab `groupId` drawing a single chart `chartId` on `selection`. */
function singleChartTab(groupId: string, chartId: string, selection: ChartSelection): ChartGroup {
  return tabOf({
    groupId,
    layoutId: SINGLE_LAYOUT_ID,
    charts: [savedChartOf(chartId, selection)],
    activeChartId: chartId,
    isActive: false,
  });
}

/** The tab the window shows: `tab` marked as the active one. */
function activeTab(tab: ChartGroup): ChartGroup {
  return { ...tab, isActive: true };
}

/** Two single-chart tabs: `group-a` showing EURUSD M5 on screen, `group-b` showing GBPUSD M15. */
function twoTabs(): ChartGroup[] {
  return [activeTab(singleChartTab('group-a', 'chart-a', EURUSD_M5)), singleChartTab('group-b', 'chart-b', GBPUSD_M15)];
}

/** The selection a test adds to a new tab: the fixture selection for the fixture account. */
const ADDED_SELECTION = { ...EURUSD_M5, accountKey: ACCOUNT_KEY };

/** The send saving `selection` for the chart `chartId` of the fixture account. */
function savedSelectionSend(chartId: string, selection: ChartSelection): Sent {
  return { cmd: 'saveSelection', chartId, accountKey: ACCOUNT_KEY, ...selection };
}

/** A backend answer that refuses with `refusal`, for the one method a test replaces. */
function refusing(refusal: Error): () => Promise<never> {
  return async () => {
    throw refusal;
  };
}

/** One tab window: its store, its actions, the failures it reported and the sends it made. */
interface TabWindow {
  readonly store: OpenChartsStore;
  readonly actions: OpenedWindow['actions'];
  readonly tabActions: ChartTabActions;
  readonly failures: readonly unknown[];
  readonly sends: readonly Sent[];
}

/** A window over `tabs`, whose loadGroups answers them and records the call among its sends. */
function openTabWindow(options: {
  readonly tabs: readonly ChartGroup[];
  readonly overrides?: Partial<ChartGroupsBackend>;
}): TabWindow {
  const onScreen = options.tabs.find((tab) => tab.isActive);
  if (onScreen === undefined) {
    throw new Error('The window needs one active tab to open on.');
  }
  const sendLog: { sends: Sent[] } = { sends: [] };
  const opened = openWindow({
    charts: onScreen.charts.slice(0, onScreen.layout.paneCount).map((chart) => chart.chartId),
    active: onScreen.activeChartId,
    group: onScreen,
    groups: options.tabs,
    overrides: {
      loadGroups: async () => {
        sendLog.sends.push({ cmd: 'loadGroups' });
        return options.tabs;
      },
      ...options.overrides,
    },
  });
  sendLog.sends = opened.sends;
  return {
    store: opened.store,
    actions: opened.actions,
    tabActions: opened.tabActions,
    failures: opened.failures,
    sends: opened.sends,
  };
}

/** A window over `tabs` whose backend answers `overrides`. */
function openTabsWindow(tabs: readonly ChartGroup[], overrides: Partial<ChartGroupsBackend> = {}): TabWindow {
  return openTabWindow({ tabs, overrides });
}

/** A window over the two fixture tabs whose backend answers `overrides`. */
function openTwoTabWindow(overrides: Partial<ChartGroupsBackend> = {}): TabWindow {
  return openTabsWindow(twoTabs(), overrides);
}

/** A two-tab window whose saveGroup tells `note` each group it saves. */
function openNotingWindow(note: (group: ChartGroup) => void, overrides: Partial<ChartGroupsBackend> = {}): TabWindow {
  return openTwoTabWindow({
    ...overrides,
    saveGroup: async (group) => {
      note(group);
    },
  });
}

/** A window over the two fixture tabs that notes the name of every tab its saveGroup is asked to save. */
function openRenamingWindow(): { readonly window: TabWindow; readonly savedNames: (string | undefined)[] } {
  const savedNames: (string | undefined)[] = [];
  const window = openNotingWindow((group) => {
    savedNames.push(group.name);
  });
  return { window, savedNames };
}

/** Makes the open chart `key` of `store` show `selection` for the fixture account, as a fresh pick does. */
function showSelectionOn(store: OpenChartsStore, key: string, selection: ChartSelection): void {
  const chart = openChartOfKey(store.getState(), key);
  const charts = store
    .getState()
    .charts.map((open) =>
      open === chart ? { ...open, session: testChartSession({ shown: selection, account: ACCOUNT }) } : open,
    );
  store.setState({ charts });
}

/** The sends a tab switch showing `chartId` and activating `groupId` makes. */
function tabSwitchSends(chartId: string, groupId: string): Sent[] {
  return [
    { cmd: 'loadGroups' },
    { cmd: 'showCharts', chartIds: [chartId], activeChartId: chartId },
    { cmd: 'activateGroup', groupId },
  ];
}

/** The send that saves the group showing `activeChartId`. */
function saveGroupSend(activeChartId: string): Sent {
  return { cmd: 'saveGroup', activeChartId };
}

/** Expects the window's tabs to have the ids `groupIds`, in order. */
function expectTabIds(window: TabWindow, groupIds: readonly string[]): void {
  expect(window.store.getState().groups.map((tab) => tab.groupId)).toEqual(groupIds);
}

/** Expects the window's open chart keys to be `chartKeys`, in order. */
function expectChartKeys(window: TabWindow, chartKeys: readonly string[]): void {
  expect(window.store.getState().charts.map((chart) => chart.key)).toEqual(chartKeys);
}

/** Expects the window to show the tab `groupId`. */
function expectShownTabId(window: TabWindow, groupId: string | undefined): void {
  expect(window.store.getState().group?.groupId).toBe(groupId);
}

/** Expects the window to show `tab`. */
function expectShownTab(window: TabWindow, tab: ChartGroup | undefined): void {
  expect(window.store.getState().group).toEqual(tab);
}

/** Expects the window's active chart key to be `activeKey`. */
function expectActiveKey(window: TabWindow, activeKey: string): void {
  expect(window.store.getState().activeKey).toBe(activeKey);
}

/** Expects the window to report no failure. */
function expectNoFailures(window: TabWindow): void {
  expect(window.failures).toEqual([]);
}

/** Expects the window to report `refusal` alone. */
function expectRefusal(window: TabWindow, refusal: unknown): void {
  expect(window.failures).toEqual([refusal]);
}

/** Expects the window to have sent nothing. */
function expectNoSends(window: TabWindow): void {
  expect(window.sends).toEqual([]);
}

/** Runs `run` on `window` and settles its sends. */
async function settleAction(window: TabWindow, run: (window: TabWindow) => void): Promise<void> {
  run(window);
  await settleSends();
}

/** Runs `run` on `window`, settles its sends and expects it to report `refusal` alone. */
async function expectRunRefusal(window: TabWindow, refusal: Error, run: (window: TabWindow) => void): Promise<void> {
  run(window);
  await settleSends();
  expectRefusal(window, refusal);
}

/** `answer` held until the test calls `letThrough`. */
function gatedAnswer<Args extends unknown[], Answer>(
  answer: (...args: Args) => Promise<Answer>,
): { readonly answer: (...args: Args) => Promise<Answer>; readonly letThrough: () => void } {
  let open = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    open = () => {
      resolve(undefined);
    };
  });
  return {
    answer: async (...args: Args) => {
      await gate;
      return answer(...args);
    },
    letThrough: () => open(),
  };
}

/** A two-tab window whose `start` runs until its showCharts waits for the test to let it answer. */
async function waitingOnShow(
  start: (window: TabWindow) => void,
  overrides: Partial<ChartGroupsBackend> = {},
): Promise<{ readonly window: TabWindow; readonly letThrough: () => void }> {
  const held = gatedAnswer(async (): Promise<void> => undefined);
  const window = openTwoTabWindow({ ...overrides, showCharts: held.answer });
  start(window);
  await settleSends();
  return { window, letThrough: held.letThrough };
}

/** Lets a held answer through and settles the sends it was holding. */
async function releaseAndSettle(letThrough: () => void): Promise<void> {
  letThrough();
  await settleSends();
}

test('showTab loads the tabs, shows the target chart and makes its tab active', async () => {
  const tabs = twoTabs();
  const window = openTabsWindow(tabs);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-b'));

  expect(window.sends).toEqual(tabSwitchSends('chart-b', 'group-b'));
  expectNoFailures(window);
  expectActiveKey(window, 'chart-b');
  expectChartKeys(window, ['chart-b']);
  expectShownTab(window, tabs[1]);
  expectTabIds(window, ['group-a', 'group-b']);
});

test('showTab completes the target layout and shows its charts before making it active', async () => {
  const target = tabOf({
    groupId: 'group-b',
    layoutId: TWO_PANE_LAYOUT_ID,
    charts: [savedChartOf('chart-b', EURUSD_M5)],
    activeChartId: 'chart-b',
    isActive: false,
  });
  const window = openTabsWindow([activeTab(singleChartTab('group-a', 'chart-a', EURUSD_M5)), target]);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-b'));

  expect(window.sends).toEqual([
    { cmd: 'loadGroups' },
    { cmd: 'createChart', groupId: 'group-b', chartId: createdChartId(1) },
    savedSelectionSend(createdChartId(1), EURUSD_M5),
    { cmd: 'showCharts', chartIds: ['chart-b', createdChartId(1)], activeChartId: 'chart-b' },
    { cmd: 'activateGroup', groupId: 'group-b' },
  ]);
  expectChartKeys(window, ['chart-b', createdChartId(1)]);
});

test('showTab does nothing for the tab already on screen', async () => {
  const tabs = twoTabs();
  const window = openTabsWindow(tabs);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-a'));

  expectNoSends(window);
  expectShownTab(window, tabs[0]);
  expect(window.store.getState().groups).toEqual(tabs);
});

test('showTab does nothing for a window without a saved group', async () => {
  const window = openTwoTabWindow();
  window.store.setState({ group: undefined, groups: [] });
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-b'));

  expectNoSends(window);
  expect(window.store.getState().groups).toEqual([]);
});

test('a refused load leaves the window on the tab it shows and reports it', async () => {
  const refusal = new Error('the tabs could not be loaded');
  const tabs = twoTabs();
  const window = openTabsWindow(tabs, { loadGroups: refusing(refusal) });
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.showTab('group-b'));

  expectNoSends(window);
  expectShownTab(window, tabs[0]);
  expectActiveKey(window, 'chart-a');
});

test('a refused show leaves the window on the tab it shows and reports it', async () => {
  const refusal = new Error('the charts could not be shown');
  const tabs = twoTabs();
  const window = openTabsWindow(tabs, refusingShows(refusal));
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.showTab('group-b'));

  expect(window.sends).toEqual([{ cmd: 'loadGroups' }]);
  expectShownTab(window, tabs[0]);
});

test('a refused activateGroup is reported and the window stays on the new tab', async () => {
  const refusal = new Error('the tab could not be made active');
  const window = openTwoTabWindow({ activateGroup: refusing(refusal) });
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.showTab('group-b'));

  expectShownTabId(window, 'group-b');
  expectActiveKey(window, 'chart-b');
});

test('the tab the window leaves keeps the symbol its open chart shows', async () => {
  const tabs = twoTabs();
  const window = openTabsWindow(tabs);
  showSelectionOn(window.store, 'chart-a', USDJPY_H1);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-b'));

  expect(window.store.getState().groups).toEqual([
    { ...tabs[0], charts: [savedChartOf('chart-a', USDJPY_H1)] },
    tabs[1],
  ]);
  expectShownTab(window, tabs[1]);
});

test('a layout change asked right before showTab finishes before it', async () => {
  const window = openTwoTabWindow();
  window.actions.changeLayout(layoutNamed(TWO_PANE_LAYOUT_ID));
  window.tabActions.showTab('group-b');
  await settleSends();

  expect(window.sends).toEqual([
    { cmd: 'loadGroups' },
    { cmd: 'createChart', groupId: 'group-a', chartId: createdChartId(1) },
    savedSelectionSend(createdChartId(1), EURUSD_M5),
    { cmd: 'showCharts', chartIds: ['chart-a', createdChartId(1)], activeChartId: 'chart-a' },
    saveGroupSend('chart-a'),
    ...tabSwitchSends('chart-b', 'group-b'),
  ]);
  expectShownTabId(window, 'group-b');
});

test('two quick showTab calls end on the last tab asked for', async () => {
  const tabs = [...twoTabs(), singleChartTab('group-c', 'chart-c', USDJPY_H1)];
  const window = openTabsWindow(tabs);
  window.tabActions.showTab('group-b');
  window.tabActions.showTab('group-c');
  await settleSends();

  expect(window.sends).toEqual([...tabSwitchSends('chart-b', 'group-b'), ...tabSwitchSends('chart-c', 'group-c')]);
  expectShownTabId(window, 'group-c');
  expectActiveKey(window, 'chart-c');
});

test('addTab creates a tab with the selection in its chart and moves the window onto it', async () => {
  const window = openTwoTabWindow();
  await settleAction(window, (tabWindow) => tabWindow.tabActions.addTab(ADDED_SELECTION));

  const createdId = createdGroupId(1);
  const chartId = `${createdId}-chart`;
  expect(window.sends).toEqual([
    { cmd: 'createGroup', groupId: createdId },
    savedSelectionSend(chartId, EURUSD_M5),
    { cmd: 'showCharts', chartIds: [chartId], activeChartId: chartId },
    { cmd: 'activateGroup', groupId: createdId },
  ]);
  expectShownTabId(window, createdId);
  expectActiveKey(window, chartId);
  expectTabIds(window, ['group-a', 'group-b', createdId]);
});

test('addTab does nothing without a symbol, a timeframe and an account key', async () => {
  const window = openTwoTabWindow();

  window.tabActions.addTab({ symbol: 'EURUSD', timeframe: 'M5', accountKey: undefined });
  window.tabActions.addTab({ symbol: undefined, timeframe: 'M5', accountKey: ACCOUNT_KEY });
  window.tabActions.addTab({ symbol: 'EURUSD', timeframe: undefined, accountKey: ACCOUNT_KEY });
  await settleSends();

  expectNoSends(window);
  expectShownTabId(window, 'group-a');
});

test('a refused createGroup leaves the window as it is and reports the refusal', async () => {
  const refusal = new Error('the tab could not be created');
  const window = openTwoTabWindow({ createGroup: refusing(refusal) });
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.addTab(ADDED_SELECTION));

  expectNoSends(window);
  expectShownTabId(window, 'group-a');
});

test('a refused save of the new tab selection undoes the tab and reports the refusal', async () => {
  const refusal = new Error('the selection could not be saved');
  const window = openTwoTabWindow({ saveSelection: refusing(refusal) });
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.addTab(ADDED_SELECTION));

  expect(window.sends).toEqual([
    { cmd: 'createGroup', groupId: createdGroupId(1) },
    { cmd: 'activateGroup', groupId: 'group-a' },
    { cmd: 'closeGroup', groupId: createdGroupId(1) },
  ]);
  expectShownTabId(window, 'group-a');
  expectTabIds(window, ['group-a', 'group-b']);
});

test('a refused show of the added tab undoes the tab and reports the refusal', async () => {
  const refusal = new Error('the charts could not be shown');
  const window = openTwoTabWindow(refusingShows(refusal));
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.addTab(ADDED_SELECTION));

  expect(window.sends).toEqual([
    { cmd: 'createGroup', groupId: createdGroupId(1) },
    savedSelectionSend(`${createdGroupId(1)}-chart`, EURUSD_M5),
    { cmd: 'activateGroup', groupId: 'group-a' },
    { cmd: 'closeGroup', groupId: createdGroupId(1) },
  ]);
  expectShownTabId(window, 'group-a');
});

test('closeTab shows the right neighbour and closes the tab on screen', async () => {
  const tabs = [...twoTabs(), singleChartTab('group-c', 'chart-c', USDJPY_H1)];
  const window = openTabsWindow(tabs);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.closeTab('group-a'));

  expect(window.sends).toEqual([...tabSwitchSends('chart-b', 'group-b'), { cmd: 'closeGroup', groupId: 'group-a' }]);
  expectShownTabId(window, 'group-b');
  expectTabIds(window, ['group-b', 'group-c']);
});

test('closeTab shows the left neighbour when the tab on screen is the last one', async () => {
  const tabs = [
    singleChartTab('group-a', 'chart-a', EURUSD_M5),
    activeTab(singleChartTab('group-b', 'chart-b', GBPUSD_M15)),
  ];
  const window = openTabsWindow(tabs);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.closeTab('group-b'));

  expect(window.sends).toEqual([...tabSwitchSends('chart-a', 'group-a'), { cmd: 'closeGroup', groupId: 'group-b' }]);
  expectShownTabId(window, 'group-a');
  expectTabIds(window, ['group-a']);
});

test('closeTab closes a tab the window does not show without moving', async () => {
  const window = openTwoTabWindow();
  await settleAction(window, (tabWindow) => tabWindow.tabActions.closeTab('group-b'));

  expect(window.sends).toEqual([{ cmd: 'closeGroup', groupId: 'group-b' }]);
  expectTabIds(window, ['group-a']);
});

test('closeTab does nothing for the last tab', async () => {
  const window = openTabsWindow([activeTab(singleChartTab('group-a', 'chart-a', EURUSD_M5))]);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.closeTab('group-a'));

  expectNoSends(window);
  expectTabIds(window, ['group-a']);
});

test('closeTab does nothing for a tab the window does not hold', async () => {
  const window = openTwoTabWindow();
  await settleAction(window, (tabWindow) => tabWindow.tabActions.closeTab('group-missing'));

  expectNoSends(window);
  expectTabIds(window, ['group-a', 'group-b']);
});

test('a tab on screen is not closed when showing its neighbour is refused', async () => {
  const refusal = new Error('the charts could not be shown');
  const window = openTwoTabWindow(refusingShows(refusal));
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.closeTab('group-a'));

  expect(window.sends).toEqual([{ cmd: 'loadGroups' }]);
  expectShownTabId(window, 'group-a');
  expectTabIds(window, ['group-a', 'group-b']);
});

test('a refused close keeps the tab in the window and reports the refusal', async () => {
  const refusal = new Error('the tab could not be closed');
  const window = openTwoTabWindow({ closeGroup: refusing(refusal) });
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.closeTab('group-b'));

  expectTabIds(window, ['group-a', 'group-b']);
});

test('renameTab trims the name into the tabs at once and saves the tab on its turn', async () => {
  const { window, savedNames } = openRenamingWindow();

  window.tabActions.renameTab('group-a', '  Scalping  ');

  expect(window.store.getState().group?.name).toBe('Scalping');
  expect(window.store.getState().groups.at(0)?.name).toBe('Scalping');
  expect(savedNames).toEqual([]);

  await settleSends();

  expectNoFailures(window);
  expect(savedNames).toEqual(['Scalping']);
});

test('renameTab with a blank name clears it', async () => {
  const window = openTwoTabWindow();

  window.tabActions.renameTab('group-a', '   ');
  await settleSends();

  expect(window.store.getState().group?.name).toBeUndefined();
  expect(window.store.getState().groups.at(0)?.name).toBeUndefined();
  expect(window.sends).toEqual([saveGroupSend('chart-a')]);
});

test('renameTab renames a tab the window does not show and saves that tab', async () => {
  const { window, savedNames } = openRenamingWindow();

  window.tabActions.renameTab('group-b', 'Swings');
  await settleSends();

  expect(window.store.getState().group?.name).toBeUndefined();
  expect(window.store.getState().groups.map((tab) => tab.name)).toEqual([undefined, 'Swings']);
  expect(savedNames).toEqual(['Swings']);
});

test('a refused rename save is reported and leaves the new name on the tab', async () => {
  const refusal = new Error('the tab could not be saved');
  const window = openTwoTabWindow({ saveGroup: refusing(refusal) });
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.renameTab('group-a', 'Scalping'));

  expect(window.store.getState().group?.name).toBe('Scalping');
});

test('reorderTabs puts the tabs in the given order at once and sends it', async () => {
  const window = openTwoTabWindow();

  window.tabActions.reorderTabs(['group-b', 'group-a']);
  expectTabIds(window, ['group-b', 'group-a']);

  await settleSends();

  expectNoFailures(window);
  expect(window.sends).toEqual([{ cmd: 'reorderGroups', groupIds: ['group-b', 'group-a'] }]);
  expectTabIds(window, ['group-b', 'group-a']);
});

test('reorderTabs does nothing unless the ids are exactly the tabs the window holds', async () => {
  const window = openTwoTabWindow();

  window.tabActions.reorderTabs(['group-b']);
  window.tabActions.reorderTabs(['group-b', 'group-a', 'group-c']);
  window.tabActions.reorderTabs(['group-b', 'group-missing']);
  await settleSends();

  expectNoSends(window);
  expectTabIds(window, ['group-a', 'group-b']);
});

test('a refused reorder is reported and the order comes from the loaded tabs again', async () => {
  const refusal = new Error('the tabs could not be reordered');
  const window = openTwoTabWindow({ reorderGroups: refusing(refusal) });

  window.tabActions.reorderTabs(['group-b', 'group-a']);
  expectTabIds(window, ['group-b', 'group-a']);

  await settleSends();

  expectRefusal(window, refusal);
  expect(window.sends).toEqual([{ cmd: 'loadGroups' }]);
  expectTabIds(window, ['group-a', 'group-b']);
});

test('a rename of the target tab made while showTab waits stays', async () => {
  const { window, letThrough } = await waitingOnShow((tabWindow) => {
    tabWindow.tabActions.showTab('group-b');
  });
  window.tabActions.renameTab('group-b', 'Renamed target');
  await releaseAndSettle(letThrough);

  expectNoFailures(window);
  expectShownTabId(window, 'group-b');
  expect(window.store.getState().group?.name).toBe('Renamed target');
  expect(window.store.getState().groups.map((tab) => tab.name)).toEqual([undefined, 'Renamed target']);
});

test('a rename of the left tab made while showTab waits stays', async () => {
  const { window, letThrough } = await waitingOnShow((tabWindow) => {
    tabWindow.tabActions.showTab('group-b');
  });
  window.tabActions.renameTab('group-a', 'Renamed left');
  await releaseAndSettle(letThrough);

  expectNoFailures(window);
  expectShownTabId(window, 'group-b');
  expect(window.store.getState().groups.map((tab) => tab.name)).toEqual(['Renamed left', undefined]);
});

test('a reorder made while showTab waits stays', async () => {
  const { window, letThrough } = await waitingOnShow((tabWindow) => {
    tabWindow.tabActions.showTab('group-b');
  });
  window.tabActions.reorderTabs(['group-b', 'group-a']);
  await releaseAndSettle(letThrough);

  expectNoFailures(window);
  expectShownTabId(window, 'group-b');
  expectTabIds(window, ['group-b', 'group-a']);
});

test('a rename made while addTab waits stays on the tabs around the new one', async () => {
  const { window, letThrough } = await waitingOnShow((tabWindow) => {
    tabWindow.tabActions.addTab(ADDED_SELECTION);
  });
  window.tabActions.renameTab('group-b', 'Renamed neighbour');
  await releaseAndSettle(letThrough);

  expectNoFailures(window);
  expectShownTabId(window, createdGroupId(1));
  expectTabIds(window, ['group-a', 'group-b', createdGroupId(1)]);
  expect(window.store.getState().groups.map((tab) => tab.name)).toEqual([undefined, 'Renamed neighbour', undefined]);
});

test('a rename made while a layout change waits stays on the group', async () => {
  const { window, letThrough } = await waitingOnShow((tabWindow) => {
    tabWindow.actions.changeLayout(layoutNamed(TWO_PANE_LAYOUT_ID));
  });
  window.tabActions.renameTab('group-a', 'Renamed layout');
  await releaseAndSettle(letThrough);

  expectNoFailures(window);
  expectShownTabId(window, 'group-a');
  expect(window.store.getState().group?.name).toBe('Renamed layout');
  expect(window.store.getState().group?.layout.id).toBe(TWO_PANE_LAYOUT_ID);
});

test('setSync and then showTab in the same turn saves the switches to the tab they were set on', async () => {
  const symbolsOn: ChartSync = { ...NO_SYNC, symbol: true };
  const savedSyncs: ChartSync[] = [];
  const { window, letThrough } = await waitingOnShow(
    (tabWindow) => {
      tabWindow.tabActions.showTab('group-b');
    },
    {
      saveGroup: async (group) => {
        savedSyncs.push(group.sync);
      },
    },
  );
  window.actions.setSync(symbolsOn);
  await releaseAndSettle(letThrough);

  expectNoFailures(window);
  expect(savedSyncs).toEqual([symbolsOn]);
  expectShownTabId(window, 'group-b');
});

test('a target missing from the loaded tabs is reported and the window stays', async () => {
  const tabs = twoTabs();
  const loaded = gatedAnswer(async () => [tabs[0]]);
  const window = openTabsWindow(tabs, { loadGroups: loaded.answer });
  window.tabActions.showTab('group-b');
  await settleSends();
  await releaseAndSettle(loaded.letThrough);

  const reported = window.failures[0];
  expect(reported).toBeInstanceOf(Error);
  expect(reported instanceof Error ? reported.message : '').toBe('The saved chart groups hold no group "group-b".');
  expectShownTab(window, tabs[0]);
  expectTabIds(window, ['group-a', 'group-b']);
});
