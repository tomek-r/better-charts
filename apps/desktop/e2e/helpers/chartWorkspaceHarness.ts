import { createChartWorkspace } from '../../src/features/chart/workspace/chartWorkspace';
import type { Mt5DataAdapter } from '../../src/features/chart/engine/bars/mt5DataAdapter';
import { DEFAULT_CHART_SETTINGS, withTimeZone } from '../../src/features/chart/chartSettings/chartSettings';
import { createChartSettingsRecord, settingsState } from '../../src/features/chart/chartSettings/chartSettingsRecord';
import type { ChartHistoryState } from '../../src/features/chart/history/chartHistory';
import { createChartHistoryRecord } from '../../src/features/chart/history/chartHistoryRecord';
import { createBridgeSession } from '../../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../../src/features/bridge/bridgeStartup';
import type { SharedBridge } from '../../src/features/bridge/SharedBridgeProvider';
import { CHART_TOOL_PLUGINS, DEFAULT_CHART_TOOL_ID } from '../../src/features/tools/registry';
import { createOpenChart } from '../../src/features/open-charts/openChart';
import { activeChartOf, createOpenChartsStore } from '../../src/features/open-charts/openChartsStore';
import { DEFAULT_TIMEFRAME } from '../../src/shared/bridge/timeframes';
import type { PendingModification } from '../../src/shared/bridge/types';

const POSITION_ID = '1001';
const STOP_LOSS = 1.08;
const SESSION_SYMBOL = 'EURUSD';
const SESSION_GENERATION = 3;
const SESSION_CHART_ERROR = 'history unavailable';
const RECORD_CHART_ID = 'chart-one';
const RECORD_SCOPE_KEY = `${RECORD_CHART_ID}\naccount-one\nEURUSD`;
const TIME_ZONE_ALTERNATIVES = ['Asia/Tokyo', 'Europe/Berlin'] as const;
const FIRST_OPEN_CHART_KEY = 'open-chart-one';
const SECOND_OPEN_CHART_KEY = 'open-chart-two';
const UNKNOWN_CHART_KEY = 'open-chart-missing';

const HELD_DRAFT: PendingModification = {
  kind: 'positionModify',
  summary: 'position 1001 SL → 1.0800',
  targetId: POSITION_ID,
  stopLoss: '1.08',
};

/** A registered tool other than the app's default, so each workspace's active tool is its own. */
function alternateToolId() {
  const plugin = CHART_TOOL_PLUGINS.find((candidate) => candidate.id !== DEFAULT_CHART_TOOL_ID);
  if (plugin === undefined) {
    throw new Error('chartWorkspaceHarness needs a second registered tool to tell two workspaces apart.');
  }
  return plugin.id;
}

/** Two workspaces side by side: one's tool choice and the other's pending draft never swap or share. */
export function readWorkspaceIsolation() {
  const firstWorkspace = createChartWorkspace();
  const secondWorkspace = createChartWorkspace();
  const pickedTool = alternateToolId();
  firstWorkspace.selectChartTool(pickedTool);
  secondWorkspace.setPendingModification(HELD_DRAFT);

  const firstState = firstWorkspace.fieldStore.getState();
  const secondState = secondWorkspace.fieldStore.getState();
  return {
    firstTookItsTool: firstState.activeChartToolId === pickedTool,
    secondKeptDefaultTool: secondState.activeChartToolId === DEFAULT_CHART_TOOL_ID,
    firstHoldsNoDraft: firstState.pendingModification === undefined,
    secondDraftSummary: secondState.pendingModification?.summary ?? 'none',
  };
}

/** A position SL drag through the modify gate: the draft recorded and the trading sync tick raised by one. */
export function readLevelDragRecord() {
  const workspace = createChartWorkspace();
  workspace.applyPositionModify({ positionId: POSITION_ID, stopLoss: STOP_LOSS });

  const state = workspace.fieldStore.getState();
  const draft = state.pendingModification;
  return {
    tradingSyncTick: state.tradingSyncTick,
    draftKind: draft?.kind ?? 'none',
    draftTargetId: draft?.targetId ?? 'none',
    draftHasStopLoss: draft?.stopLoss !== undefined,
    draftSummary: draft?.summary ?? 'none',
  };
}

/** The same drag with the execution gate absent, then closed, then open: only the open gate dispatches. */
export function readLevelDragDispatch() {
  const workspace = createChartWorkspace();
  const dispatchedDrafts: PendingModification[] = [];
  const collectDraft = (draft: PendingModification) => {
    dispatchedDrafts.push(draft);
  };
  const dragStopLoss = () => workspace.applyPositionModify({ positionId: POSITION_ID, stopLoss: STOP_LOSS });

  dragStopLoss();
  workspace.dragModifyRef.current = { enabled: false, dispatch: collectDraft };
  dragStopLoss();
  workspace.dragModifyRef.current = { enabled: true, dispatch: collectDraft };
  dragStopLoss();

  return {
    dispatchedCount: dispatchedDrafts.length,
    dispatchedKinds: dispatchedDrafts.map((draft) => draft.kind),
    tradingSyncTick: workspace.fieldStore.getState().tradingSyncTick,
  };
}

interface HistoryRequest {
  symbol: string;
  timeframe: string;
  bars: number;
}

/** A shared bridge part for sessions built outside React. */
function createSharedPart(): SharedBridge {
  return { stores: createSharedBridgeStores(), startup: createBridgeStartup() };
}

/** A fake adapter whose history requests are recorded with their arguments. */
function recordingAdapter(requests: HistoryRequest[]): Mt5DataAdapter {
  return {
    requestHistory: (symbol: string, timeframe: string, bars: number) => {
      requests.push({ symbol, timeframe, bars });
      return Promise.resolve();
    },
  } as unknown as Mt5DataAdapter;
}

/** Two bridge sessions on one shared part keep their own selection refs and market stores. */
export function readBridgeSessionIsolation() {
  const shared = createSharedPart();
  const firstSession = createBridgeSession({ shared, workspace: createChartWorkspace() });
  const secondSession = createBridgeSession({ shared, workspace: createChartWorkspace() });
  firstSession.currentSymbol.current = SESSION_SYMBOL;
  firstSession.requestGeneration.current = SESSION_GENERATION;
  firstSession.setChartError(SESSION_CHART_ERROR);

  return {
    firstCurrentSymbol: firstSession.currentSymbol.current ?? 'none',
    secondCurrentSymbol: secondSession.currentSymbol.current ?? 'none',
    firstRequestGeneration: firstSession.requestGeneration.current,
    secondRequestGeneration: secondSession.requestGeneration.current,
    firstChartError: firstSession.stores.market.getState().chartError ?? 'none',
    secondChartError: secondSession.stores.market.getState().chartError ?? 'none',
    sharesConnectionStore: firstSession.stores.connection === secondSession.stores.connection,
    sharesMarketStore: firstSession.stores.market === secondSession.stores.market,
  };
}

/** An interval pick asks only its own session's adapter and leaves the other session's loading timeframe alone. */
export async function readBridgeSessionIntervalPick() {
  const shared = createSharedPart();
  const firstWorkspace = createChartWorkspace();
  const secondWorkspace = createChartWorkspace();
  const firstRequests: HistoryRequest[] = [];
  const secondRequests: HistoryRequest[] = [];
  firstWorkspace.adapterRef.current = recordingAdapter(firstRequests);
  secondWorkspace.adapterRef.current = recordingAdapter(secondRequests);
  const firstSession = createBridgeSession({ shared, workspace: firstWorkspace });
  const secondSession = createBridgeSession({ shared, workspace: secondWorkspace });
  firstSession.setStatus({ state: 'connected' });
  firstSession.setSnapshot({ ...firstSession.stores.market.getState().snapshot, symbol: SESSION_SYMBOL });
  await firstSession.actions.requestInterval(DEFAULT_TIMEFRAME);

  const firstRequest = firstRequests[0];
  return {
    firstRequestCount: firstRequests.length,
    secondRequestCount: secondRequests.length,
    firstRequestSymbol: firstRequest?.symbol ?? 'none',
    firstRequestTimeframe: firstRequest?.timeframe ?? 'none',
    firstRequestBarsFinite: firstRequest !== undefined && Number.isFinite(firstRequest.bars),
    firstLoadingTimeframe: firstSession.loadingTimeframeRef.current ?? 'none',
    secondLoadingTimeframe: secondSession.loadingTimeframeRef.current ?? 'none',
    secondMarketLoadingTimeframe: secondSession.stores.market.getState().loadingTimeframe ?? 'none',
  };
}

/** A pick while the bridge is not connected asks for no history and starts no loading timeframe. */
export async function readUnconnectedBridgeSessionPick() {
  const shared = createSharedPart();
  const workspace = createChartWorkspace();
  const requests: HistoryRequest[] = [];
  workspace.adapterRef.current = recordingAdapter(requests);
  const session = createBridgeSession({ shared, workspace });
  session.setSnapshot({ ...session.stores.market.getState().snapshot, symbol: SESSION_SYMBOL });
  await session.actions.requestInterval(DEFAULT_TIMEFRAME);
  await session.actions.chooseSymbolByName(SESSION_SYMBOL);

  return {
    requestCount: requests.length,
    loadingTimeframe: session.loadingTimeframeRef.current ?? 'none',
    marketLoadingTimeframe: session.stores.market.getState().loadingTimeframe ?? 'none',
  };
}

/** A time zone the default settings do not show, so a step built with it differs from them. */
function alternateTimeZone(): string {
  const [first, second] = TIME_ZONE_ALTERNATIVES;
  return DEFAULT_CHART_SETTINGS.timeZone === first ? second : first;
}

/** Two settings records: the chart id and the loaded state of one never reach the other. */
export function readChartSettingsRecordIsolation() {
  const firstRecord = createChartSettingsRecord();
  const secondRecord = createChartSettingsRecord();
  firstRecord.fieldStore.setters.setChartId(RECORD_CHART_ID);
  firstRecord.fieldStore.setters.setState(settingsState(RECORD_SCOPE_KEY, undefined));

  const firstState = firstRecord.fieldStore.getState();
  const secondState = secondRecord.fieldStore.getState();
  return {
    firstChartId: firstState.chartId ?? 'none',
    secondChartId: secondState.chartId ?? 'none',
    firstScopeKey: firstState.state?.scopeKey ?? 'none',
    secondHoldsNoState: secondState.state === undefined,
  };
}

/** A record built for the chart its caller names starts on that id; one built without starts unknown. */
export function readChartSettingsRecordChartId() {
  const namedRecord = createChartSettingsRecord(RECORD_CHART_ID);
  const unnamedRecord = createChartSettingsRecord();
  return {
    namedChartId: namedRecord.fieldStore.getState().chartId ?? 'none',
    unnamedChartId: unnamedRecord.fieldStore.getState().chartId ?? 'none',
  };
}

/** Two history records: a step recorded in one is no step of the other. */
export function readChartHistoryRecordIsolation() {
  const firstRecord = createChartHistoryRecord();
  const secondRecord = createChartHistoryRecord();
  const freshSteps = createChartHistoryRecord().histories.steps();
  const opened: ChartHistoryState = { drawings: [], settings: DEFAULT_CHART_SETTINGS };
  firstRecord.histories.open(RECORD_SCOPE_KEY, opened);
  firstRecord.histories.record({ ...opened, settings: withTimeZone(opened.settings, alternateTimeZone()) });

  return {
    firstSteps: firstRecord.histories.steps(),
    secondSteps: secondRecord.histories.steps(),
    freshSteps,
  };
}

/** A window's open charts start on the one chart it opens, and that chart is the active one. */
export function readOpenChartsStartup() {
  const store = createOpenChartsStore(createSharedPart());
  const { charts, activeKey } = store.getState();
  const activeChart = activeChartOf(store.getState());
  return {
    chartCount: charts.length,
    activeKeyNamesItsChart: activeChart.key === activeKey,
    activeChartIsTheOnlyChart: charts.length === 1 && charts[0] === activeChart,
  };
}

/** Two open charts on one shared bridge part keep their own four records and share the connection store. */
export function readOpenChartIsolation() {
  const shared = createSharedPart();
  const firstChart = createOpenChart({ shared, key: FIRST_OPEN_CHART_KEY });
  const secondChart = createOpenChart({ shared, key: SECOND_OPEN_CHART_KEY });

  return {
    distinctWorkspaces: firstChart.workspace !== secondChart.workspace,
    distinctSessions: firstChart.session !== secondChart.session,
    distinctSettings: firstChart.settings !== secondChart.settings,
    distinctHistories: firstChart.history !== secondChart.history,
    distinctMarketStores: firstChart.session.stores.market !== secondChart.session.stores.market,
    sharedConnectionStore: firstChart.session.stores.connection === secondChart.session.stores.connection,
  };
}

/** With two charts open the active chart follows the active key, and an unknown key is refused by name. */
export function readActiveChartSelection() {
  const shared = createSharedPart();
  const store = createOpenChartsStore(shared);
  const [firstChart] = store.getState().charts;
  if (firstChart === undefined) {
    throw new Error('the open charts store opened no chart to select');
  }
  const secondChart = createOpenChart({ shared, key: SECOND_OPEN_CHART_KEY });
  store.setters.setCharts([firstChart, secondChart]);
  store.setters.setActiveKey(secondChart.key);
  const followedSecondChart = activeChartOf(store.getState()) === secondChart;

  store.setters.setActiveKey(UNKNOWN_CHART_KEY);
  let unknownKeyError = 'no error';
  try {
    activeChartOf(store.getState());
  } catch (error: unknown) {
    unknownKeyError = error instanceof Error ? error.message : 'not an error';
  }
  return { followedSecondChart, unknownKeyError };
}
