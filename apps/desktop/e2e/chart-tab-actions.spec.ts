import { expect, test } from '@playwright/test';
import { accountIdentityKey } from '../src/features/bridge/lastChartSelection/lastChartSelection';
import type { ChartGroup, ChartSelection, ChartSync, SavedChart } from '../src/features/chart-groups/chartGroups';
import type { ChartGroupsBackend } from '../src/features/chart-groups/chartGroupsBackend';
import { evenLayoutSizes } from '../src/features/chart/layout/chartLayoutSizes';
import { findChartLayout, type ChartLayout } from '../src/features/chart/layout/chartLayouts';
import { openChartOfKey } from '../src/features/open-charts/openChartsStore';
import {
  createdChartId,
  createdGroupId,
  EURUSD_M5,
  GBPUSD_M15,
  openWindow,
  refusingShows,
  settleSends,
  testChartSession,
  TWO_PANE_LAYOUT_ID,
  USDJPY_H1,
  type OpenedWindow,
  type Sent,
} from './helpers/openChartsWindow';

const SINGLE_LAYOUT_ID = 'single';
const ACCOUNT = { accountLogin: '7001', brokerServer: 'Demo-Server' };
const NO_SYNC: ChartSync = { symbol: false, interval: false, crosshair: false, time: false, dateRange: false };

function fixtureAccountKey(): string {
  const key = accountIdentityKey(ACCOUNT.accountLogin, ACCOUNT.brokerServer);
  if (key === undefined) {
    throw new Error('The fixture account has no identity key.');
  }
  return key;
}

const ACCOUNT_KEY = fixtureAccountKey();

function layoutNamed(layoutId: string): ChartLayout {
  const layout = findChartLayout(layoutId);
  if (layout === undefined) {
    throw new Error(`No chart layout has the id "${layoutId}".`);
  }
  return layout;
}

function savedChartOf(chartId: string, selection: ChartSelection): SavedChart {
  return { chartId, templateId: 'default', selections: new Map([[ACCOUNT_KEY, selection]]) };
}

function tabOf(groupId: string, layoutId: string, charts: readonly SavedChart[], activeChartId: string): ChartGroup {
  const layout = layoutNamed(layoutId);
  const sizes = evenLayoutSizes(layout);
  return { groupId, name: undefined, layout, sizes, sync: NO_SYNC, activeChartId, isActive: false, charts };
}

function singleChartTab(groupId: string, chartId: string, selection: ChartSelection): ChartGroup {
  return tabOf(groupId, SINGLE_LAYOUT_ID, [savedChartOf(chartId, selection)], chartId);
}

function activeTab(tab: ChartGroup): ChartGroup {
  return { ...tab, isActive: true };
}

function twoTabs(): ChartGroup[] {
  const onScreen = activeTab(singleChartTab('group-a', 'chart-a', EURUSD_M5));
  return [onScreen, singleChartTab('group-b', 'chart-b', GBPUSD_M15)];
}

const ADDED_SELECTION = { ...EURUSD_M5, accountKey: ACCOUNT_KEY };

function savedSelectionSend(chartId: string, selection: ChartSelection): Sent {
  return { cmd: 'saveSelection', chartId, accountKey: ACCOUNT_KEY, ...selection };
}

function refusing(refusal: Error): () => Promise<never> {
  return async () => {
    throw refusal;
  };
}

function openTabWindow(tabs: readonly ChartGroup[], overrides: Partial<ChartGroupsBackend> = {}): OpenedWindow {
  const onScreen = tabs.find((tab) => tab.isActive);
  if (onScreen === undefined) {
    throw new Error('The window needs one active tab to open on.');
  }
  // openWindow builds the send log, so the load send is logged through this holder.
  let sendLog: Sent[] = [];
  const opened = openWindow({
    charts: onScreen.charts.slice(0, onScreen.layout.paneCount).map((chart) => chart.chartId),
    active: onScreen.activeChartId,
    group: onScreen,
    groups: tabs,
    overrides: {
      loadGroups: async () => {
        sendLog.push({ cmd: 'loadGroups' });
        return tabs;
      },
      ...overrides,
    },
  });
  sendLog = opened.sends;
  return opened;
}

function openTwoTabWindow(overrides: Partial<ChartGroupsBackend> = {}): OpenedWindow {
  return openTabWindow(twoTabs(), overrides);
}

function openRenamingWindow(): { readonly window: OpenedWindow; readonly savedNames: (string | undefined)[] } {
  const savedNames: (string | undefined)[] = [];
  const saveGroup: ChartGroupsBackend['saveGroup'] = async (group) => {
    savedNames.push(group.name);
  };
  return { window: openTwoTabWindow({ saveGroup }), savedNames };
}

function tabSwitchSends(chartIds: readonly string[], activeChartId: string, groupId: string): Sent[] {
  return [{ cmd: 'loadGroups' }, { cmd: 'showCharts', chartIds, activeChartId }, { cmd: 'activateGroup', groupId }];
}

/**
 * The sends a refused `addTab` leaves: its new tab created, the selections saved for it before the
 * refusal, the window back on `group-a` and the new tab closed again.
 */
function undoneAddTabSends(...savedSelections: readonly Sent[]): Sent[] {
  return [
    { cmd: 'createGroup', groupId: createdGroupId(1) },
    ...savedSelections,
    { cmd: 'activateGroup', groupId: 'group-a' },
    { cmd: 'closeGroup', groupId: createdGroupId(1) },
  ];
}

function expectTabIds(window: OpenedWindow, groupIds: readonly string[]): void {
  expect(window.store.getState().groups.map((tab) => tab.groupId)).toEqual(groupIds);
}

function expectNoSendsOnOpeningTab(window: OpenedWindow): void {
  expect(window.sends).toEqual([]);
  expect(window.store.getState().group?.groupId).toBe('group-a');
}

type WindowAction = (window: OpenedWindow) => void;

async function settleAction(window: OpenedWindow, run: WindowAction): Promise<void> {
  run(window);
  await settleSends();
}

async function expectRunRefusal(window: OpenedWindow, refusal: Error, run: WindowAction): Promise<void> {
  await settleAction(window, run);
  expect(window.failures).toEqual([refusal]);
}

async function reorderTabsAndSettle(window: OpenedWindow, groupIds: readonly string[]): Promise<void> {
  window.tabActions.reorderTabs(groupIds);
  expectTabIds(window, groupIds);
  await settleSends();
}

type HeldWindow = { readonly window: OpenedWindow; readonly letThrough: () => void };

function gatedAnswer<Args extends unknown[], Answer>(
  answer: (...args: Args) => Promise<Answer>,
): { readonly answer: (...args: Args) => Promise<Answer>; readonly letThrough: () => void } {
  let openGate = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    openGate = () => resolve(undefined);
  });
  const held = async (...args: Args): Promise<Answer> => {
    await gate;
    return answer(...args);
  };
  return { answer: held, letThrough: () => openGate() };
}

async function waitingOnShow(start: WindowAction, overrides: Partial<ChartGroupsBackend> = {}): Promise<HeldWindow> {
  const held = gatedAnswer(async (): Promise<void> => undefined);
  const window = openTwoTabWindow({ ...overrides, showCharts: held.answer });
  await settleAction(window, start);
  return { window, letThrough: held.letThrough };
}

async function releaseAndSettle(letThrough: () => void): Promise<void> {
  letThrough();
  await settleSends();
}

test('showTab loads the tabs, shows the target chart and keeps the left tab live', async () => {
  const tabs = twoTabs();
  const window = openTabWindow(tabs);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-b'));
  expect(window.sends).toEqual(tabSwitchSends(['chart-b', 'chart-a'], 'chart-b', 'group-b'));
  expect(window.failures).toEqual([]);
  expect(window.store.getState().activeKey).toBe('chart-b');
  expect(window.store.getState().charts.map((chart) => chart.key)).toEqual(['chart-b']);
  expect(window.store.getState().hiddenTabs?.map((tab) => tab.groupId)).toEqual(['group-a']);
  expect(window.store.getState().group).toEqual(tabs[1]);
  expectTabIds(window, ['group-a', 'group-b']);
});

test('showTab completes the target layout and shows its charts before making it active', async () => {
  const target = tabOf('group-b', TWO_PANE_LAYOUT_ID, [savedChartOf('chart-b', EURUSD_M5)], 'chart-b');
  const window = openTabWindow([activeTab(singleChartTab('group-a', 'chart-a', EURUSD_M5)), target]);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-b'));
  expect(window.sends).toEqual([
    { cmd: 'loadGroups' },
    { cmd: 'createChart', groupId: 'group-b', chartId: createdChartId(1) },
    savedSelectionSend(createdChartId(1), EURUSD_M5),
    { cmd: 'showCharts', chartIds: ['chart-b', createdChartId(1), 'chart-a'], activeChartId: 'chart-b' },
    { cmd: 'activateGroup', groupId: 'group-b' },
  ]);
  expect(window.store.getState().charts.map((chart) => chart.key)).toEqual(['chart-b', createdChartId(1)]);
});

test('showTab does nothing for the tab already on screen', async () => {
  const tabs = twoTabs();
  const window = openTabWindow(tabs);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-a'));
  expect(window.sends).toEqual([]);
  expect(window.store.getState().group).toEqual(tabs[0]);
  expect(window.store.getState().groups).toEqual(tabs);
});

test('showTab does nothing for a window without a saved group', async () => {
  const window = openTwoTabWindow();
  window.store.setState({ group: undefined, groups: [] });
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-b'));
  expect(window.sends).toEqual([]);
  expect(window.store.getState().groups).toEqual([]);
});

test('a refused load leaves the window on the tab it shows and reports it', async () => {
  const refusal = new Error('the tabs could not be loaded');
  const tabs = twoTabs();
  const window = openTabWindow(tabs, { loadGroups: refusing(refusal) });
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.showTab('group-b'));
  expect(window.sends).toEqual([]);
  expect(window.store.getState().group).toEqual(tabs[0]);
  expect(window.store.getState().activeKey).toBe('chart-a');
});

test('a refused show leaves the window on the tab it shows and reports it', async () => {
  const refusal = new Error('the charts could not be shown');
  const tabs = twoTabs();
  const window = openTabWindow(tabs, refusingShows(refusal));
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.showTab('group-b'));
  expect(window.sends).toEqual([{ cmd: 'loadGroups' }]);
  expect(window.store.getState().group).toEqual(tabs[0]);
});

test('a refused activateGroup is reported and the window stays on the new tab', async () => {
  const refusal = new Error('the tab could not be made active');
  const window = openTwoTabWindow({ activateGroup: refusing(refusal) });
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.showTab('group-b'));
  expect(window.store.getState().group?.groupId).toBe('group-b');
  expect(window.store.getState().activeKey).toBe('chart-b');
});

function openWindowWithChartAShowing(tabs: readonly ChartGroup[], selection: ChartSelection): OpenedWindow {
  const window = openTabWindow(tabs);
  const chart = openChartOfKey(window.store.getState(), 'chart-a');
  const shown = testChartSession({ shown: selection, account: ACCOUNT });
  window.store.setState({
    charts: window.store.getState().charts.map((open) => (open === chart ? { ...open, session: shown } : open)),
  });
  return window;
}

test('the tab the window leaves keeps the symbol its open chart shows', async () => {
  const tabs = twoTabs();
  const window = openWindowWithChartAShowing(tabs, USDJPY_H1);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-b'));
  expect(window.store.getState().groups).toEqual([
    { ...tabs[0], charts: [savedChartOf('chart-a', USDJPY_H1)] },
    tabs[1],
  ]);
  expect(window.store.getState().group).toEqual(tabs[1]);
});

test('switching back to a cached tab skips loadGroups and reuses the same chart instance', async () => {
  const tabs = twoTabs();
  const window = openWindowWithChartAShowing(tabs, USDJPY_H1);
  const originalChart = window.store.getState().charts[0];
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-b'));
  window.sends.length = 0;
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-a'));
  expect(window.sends).toEqual([
    { cmd: 'showCharts', chartIds: ['chart-a', 'chart-b'], activeChartId: 'chart-a' },
    { cmd: 'activateGroup', groupId: 'group-a' },
  ]);
  expect(window.store.getState().group?.groupId).toBe('group-a');
  expect(window.store.getState().charts[0]).toBe(originalChart);
  expect(window.store.getState().group?.charts[0]?.selections.get(ACCOUNT_KEY)).toEqual(USDJPY_H1);
});

test('evicts the least-recently-used hidden tab when total live charts exceed eight', async () => {
  const fourPane = 'rows-2-2';
  const groupA = activeTab(
    tabOf(
      'group-a',
      fourPane,
      ['a1', 'a2', 'a3', 'a4'].map((id) => savedChartOf(id, EURUSD_M5)),
      'a1',
    ),
  );
  const groupB = tabOf(
    'group-b',
    fourPane,
    ['b1', 'b2', 'b3', 'b4'].map((id) => savedChartOf(id, GBPUSD_M15)),
    'b1',
  );
  const groupC = singleChartTab('group-c', 'c1', USDJPY_H1);
  const window = openTabWindow([groupA, groupB, groupC]);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-b'));
  expect(window.store.getState().hiddenTabs?.map((tab) => tab.groupId)).toEqual(['group-a']);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-c'));
  expect(window.store.getState().hiddenTabs?.map((tab) => tab.groupId)).toEqual(['group-b']);
  expect(window.sends.at(-2)).toEqual({
    cmd: 'showCharts',
    chartIds: ['c1', 'b1', 'b2', 'b3', 'b4'],
    activeChartId: 'c1',
  });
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
    { cmd: 'saveGroup', activeChartId: 'chart-a' },
    ...tabSwitchSends(['chart-b', 'chart-a', createdChartId(1)], 'chart-b', 'group-b'),
  ]);
  expect(window.store.getState().group?.groupId).toBe('group-b');
});

test('two quick showTab calls end on the last tab asked for', async () => {
  const window = openTabWindow([...twoTabs(), singleChartTab('group-c', 'chart-c', USDJPY_H1)]);
  window.tabActions.showTab('group-b');
  window.tabActions.showTab('group-c');
  await settleSends();
  expect(window.sends).toEqual([
    ...tabSwitchSends(['chart-b', 'chart-a'], 'chart-b', 'group-b'),
    ...tabSwitchSends(['chart-c', 'chart-b', 'chart-a'], 'chart-c', 'group-c'),
  ]);
  expect(window.store.getState().group?.groupId).toBe('group-c');
  expect(window.store.getState().activeKey).toBe('chart-c');
});

test('addTab creates a tab with the selection in its chart and moves the window onto it', async () => {
  const window = openTwoTabWindow();
  await settleAction(window, (tabWindow) => tabWindow.tabActions.addTab(ADDED_SELECTION));
  const createdId = createdGroupId(1);
  const chartId = `${createdId}-chart`;
  expect(window.sends).toEqual([
    { cmd: 'createGroup', groupId: createdId },
    savedSelectionSend(chartId, EURUSD_M5),
    { cmd: 'showCharts', chartIds: [chartId, 'chart-a'], activeChartId: chartId },
    { cmd: 'activateGroup', groupId: createdId },
  ]);
  expect(window.store.getState().group?.groupId).toBe(createdId);
  expect(window.store.getState().activeKey).toBe(chartId);
  expectTabIds(window, ['group-a', 'group-b', createdId]);
});

test('addTab does nothing without a symbol, a timeframe and an account key', async () => {
  const window = openTwoTabWindow();
  window.tabActions.addTab({ symbol: 'EURUSD', timeframe: 'M5', accountKey: undefined });
  window.tabActions.addTab({ symbol: undefined, timeframe: 'M5', accountKey: ACCOUNT_KEY });
  window.tabActions.addTab({ symbol: 'EURUSD', timeframe: undefined, accountKey: ACCOUNT_KEY });
  await settleSends();
  expectNoSendsOnOpeningTab(window);
});

test('a refused createGroup leaves the window as it is and reports the refusal', async () => {
  const refusal = new Error('the tab could not be created');
  const window = openTwoTabWindow({ createGroup: refusing(refusal) });
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.addTab(ADDED_SELECTION));
  expectNoSendsOnOpeningTab(window);
});

test('a refused save of the new tab selection undoes the tab and reports the refusal', async () => {
  const refusal = new Error('the selection could not be saved');
  const window = openTwoTabWindow({ saveSelection: refusing(refusal) });
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.addTab(ADDED_SELECTION));
  expect(window.sends).toEqual(undoneAddTabSends());
  expect(window.store.getState().group?.groupId).toBe('group-a');
  expectTabIds(window, ['group-a', 'group-b']);
});

test('a refused show of the added tab undoes the tab and reports the refusal', async () => {
  const refusal = new Error('the charts could not be shown');
  const window = openTwoTabWindow(refusingShows(refusal));
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.addTab(ADDED_SELECTION));
  expect(window.sends).toEqual(undoneAddTabSends(savedSelectionSend(`${createdGroupId(1)}-chart`, EURUSD_M5)));
  expect(window.store.getState().group?.groupId).toBe('group-a');
});

test('closeTab shows the right neighbour and closes the tab on screen', async () => {
  const window = openTabWindow([...twoTabs(), singleChartTab('group-c', 'chart-c', USDJPY_H1)]);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.closeTab('group-a'));
  expect(window.sends).toEqual([
    ...tabSwitchSends(['chart-b'], 'chart-b', 'group-b'),
    { cmd: 'closeGroup', groupId: 'group-a' },
  ]);
  expect(window.store.getState().group?.groupId).toBe('group-b');
  expectTabIds(window, ['group-b', 'group-c']);
});

test('closeTab shows the left neighbour when the tab on screen is the last one', async () => {
  const window = openTabWindow([
    singleChartTab('group-a', 'chart-a', EURUSD_M5),
    activeTab(singleChartTab('group-b', 'chart-b', GBPUSD_M15)),
  ]);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.closeTab('group-b'));
  expect(window.sends).toEqual([
    ...tabSwitchSends(['chart-a'], 'chart-a', 'group-a'),
    { cmd: 'closeGroup', groupId: 'group-b' },
  ]);
  expect(window.store.getState().group?.groupId).toBe('group-a');
  expectTabIds(window, ['group-a']);
});

test('closeTab closes a tab the window does not show without moving', async () => {
  const window = openTwoTabWindow();
  await settleAction(window, (tabWindow) => tabWindow.tabActions.closeTab('group-b'));
  expect(window.sends).toEqual([{ cmd: 'closeGroup', groupId: 'group-b' }]);
  expectTabIds(window, ['group-a']);
});

test('closeTab removes a cached hidden tab from showCharts before closing it', async () => {
  const window = openTwoTabWindow();
  await settleAction(window, (tabWindow) => tabWindow.tabActions.showTab('group-b'));
  window.sends.length = 0;
  await settleAction(window, (tabWindow) => tabWindow.tabActions.closeTab('group-a'));
  expect(window.sends).toEqual([
    { cmd: 'showCharts', chartIds: ['chart-b'], activeChartId: 'chart-b' },
    { cmd: 'closeGroup', groupId: 'group-a' },
  ]);
  expect(window.store.getState().hiddenTabs).toEqual([]);
  expectTabIds(window, ['group-b']);
});

test('closeTab does nothing for the last tab', async () => {
  const window = openTabWindow([activeTab(singleChartTab('group-a', 'chart-a', EURUSD_M5))]);
  await settleAction(window, (tabWindow) => tabWindow.tabActions.closeTab('group-a'));
  expect(window.sends).toEqual([]);
  expectTabIds(window, ['group-a']);
});

test('closeTab does nothing for a tab the window does not hold', async () => {
  const window = openTwoTabWindow();
  await settleAction(window, (tabWindow) => tabWindow.tabActions.closeTab('group-missing'));
  expect(window.sends).toEqual([]);
  expectTabIds(window, ['group-a', 'group-b']);
});

test('a tab on screen is not closed when showing its neighbour is refused', async () => {
  const refusal = new Error('the charts could not be shown');
  const window = openTwoTabWindow(refusingShows(refusal));
  await expectRunRefusal(window, refusal, (tabWindow) => tabWindow.tabActions.closeTab('group-a'));
  expect(window.sends).toEqual([{ cmd: 'loadGroups' }]);
  expect(window.store.getState().group?.groupId).toBe('group-a');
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
  expect(window.failures).toEqual([]);
  expect(savedNames).toEqual(['Scalping']);
});

test('renameTab with a blank name clears it', async () => {
  const window = openTwoTabWindow();
  window.tabActions.renameTab('group-a', '   ');
  await settleSends();
  expect(window.store.getState().group?.name).toBeUndefined();
  expect(window.store.getState().groups.at(0)?.name).toBeUndefined();
  expect(window.sends).toEqual([{ cmd: 'saveGroup', activeChartId: 'chart-a' }]);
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
  await reorderTabsAndSettle(window, ['group-b', 'group-a']);
  expect(window.failures).toEqual([]);
  expect(window.sends).toEqual([{ cmd: 'reorderGroups', groupIds: ['group-b', 'group-a'] }]);
  expectTabIds(window, ['group-b', 'group-a']);
});

test('reorderTabs does nothing unless the ids are exactly the tabs the window holds', async () => {
  const window = openTwoTabWindow();
  window.tabActions.reorderTabs(['group-b']);
  window.tabActions.reorderTabs(['group-b', 'group-a', 'group-c']);
  window.tabActions.reorderTabs(['group-b', 'group-missing']);
  await settleSends();
  expect(window.sends).toEqual([]);
  expectTabIds(window, ['group-a', 'group-b']);
});

test('a refused reorder is reported and the order comes from the loaded tabs again', async () => {
  const refusal = new Error('the tabs could not be reordered');
  const window = openTwoTabWindow({ reorderGroups: refusing(refusal) });
  await reorderTabsAndSettle(window, ['group-b', 'group-a']);
  expect(window.failures).toEqual([refusal]);
  expect(window.sends).toEqual([{ cmd: 'loadGroups' }]);
  expectTabIds(window, ['group-a', 'group-b']);
});

test('a rename of the target tab made while showTab waits stays', async () => {
  const { window, letThrough } = await waitingOnShow((tabWindow) => {
    tabWindow.tabActions.showTab('group-b');
  });
  window.tabActions.renameTab('group-b', 'Renamed target');
  await releaseAndSettle(letThrough);
  expect(window.failures).toEqual([]);
  expect(window.store.getState().group?.groupId).toBe('group-b');
  expect(window.store.getState().group?.name).toBe('Renamed target');
  expect(window.store.getState().groups.map((tab) => tab.name)).toEqual([undefined, 'Renamed target']);
});

test('a rename of the left tab made while showTab waits stays', async () => {
  const { window, letThrough } = await waitingOnShow((tabWindow) => {
    tabWindow.tabActions.showTab('group-b');
  });
  window.tabActions.renameTab('group-a', 'Renamed left');
  await releaseAndSettle(letThrough);
  expect(window.failures).toEqual([]);
  expect(window.store.getState().group?.groupId).toBe('group-b');
  expect(window.store.getState().groups.map((tab) => tab.name)).toEqual(['Renamed left', undefined]);
});

test('a reorder made while showTab waits stays', async () => {
  const { window, letThrough } = await waitingOnShow((tabWindow) => {
    tabWindow.tabActions.showTab('group-b');
  });
  window.tabActions.reorderTabs(['group-b', 'group-a']);
  await releaseAndSettle(letThrough);
  expect(window.failures).toEqual([]);
  expect(window.store.getState().group?.groupId).toBe('group-b');
  expectTabIds(window, ['group-b', 'group-a']);
});

test('a rename made while addTab waits stays on the tabs around the new one', async () => {
  const { window, letThrough } = await waitingOnShow((tabWindow) => {
    tabWindow.tabActions.addTab(ADDED_SELECTION);
  });
  window.tabActions.renameTab('group-b', 'Renamed neighbour');
  await releaseAndSettle(letThrough);
  expect(window.failures).toEqual([]);
  expect(window.store.getState().group?.groupId).toBe(createdGroupId(1));
  expectTabIds(window, ['group-a', 'group-b', createdGroupId(1)]);
  expect(window.store.getState().groups.map((tab) => tab.name)).toEqual([undefined, 'Renamed neighbour', undefined]);
});

test('a rename made while a layout change waits stays on the group', async () => {
  const { window, letThrough } = await waitingOnShow((tabWindow) => {
    tabWindow.actions.changeLayout(layoutNamed(TWO_PANE_LAYOUT_ID));
  });
  window.tabActions.renameTab('group-a', 'Renamed layout');
  await releaseAndSettle(letThrough);
  expect(window.failures).toEqual([]);
  expect(window.store.getState().group?.groupId).toBe('group-a');
  expect(window.store.getState().group?.name).toBe('Renamed layout');
  expect(window.store.getState().group?.layout.id).toBe(TWO_PANE_LAYOUT_ID);
});

test('setSync and then showTab in the same turn saves the switches to the tab they were set on', async () => {
  const symbolsOn: ChartSync = { ...NO_SYNC, symbol: true };
  const savedSyncs: ChartSync[] = [];
  const saveGroup: ChartGroupsBackend['saveGroup'] = async (group) => {
    savedSyncs.push(group.sync);
  };
  const { window, letThrough } = await waitingOnShow(
    (tabWindow) => {
      tabWindow.tabActions.showTab('group-b');
    },
    { saveGroup },
  );
  window.actions.setSync(symbolsOn);
  await releaseAndSettle(letThrough);
  expect(window.failures).toEqual([]);
  expect(savedSyncs).toEqual([symbolsOn]);
  expect(window.store.getState().group?.groupId).toBe('group-b');
});

test('a target missing from the loaded tabs is reported and the window stays', async () => {
  const tabs = twoTabs();
  const loaded = gatedAnswer(async () => [tabs[0]]);
  const window = openTabWindow(tabs, { loadGroups: loaded.answer });
  window.tabActions.showTab('group-b');
  await settleSends();
  await releaseAndSettle(loaded.letThrough);
  const reported = window.failures[0];
  expect(reported).toBeInstanceOf(Error);
  expect(reported instanceof Error ? reported.message : '').toBe('The saved chart groups hold no group "group-b".');
  expect(window.store.getState().group).toEqual(tabs[0]);
  expectTabIds(window, ['group-a', 'group-b']);
});
