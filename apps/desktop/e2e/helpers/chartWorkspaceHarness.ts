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
const RECORD_CHART_ID = 'chart-one';
const RECORD_SCOPE_KEY = `${RECORD_CHART_ID}\naccount-one\nEURUSD`;
const TIME_ZONES = ['Asia/Tokyo', 'Europe/Berlin'] as const;
const SECOND_OPEN_CHART_KEY = 'open-chart-two';

const HELD_DRAFT: PendingModification = {
  kind: 'positionModify',
  summary: 'position 1001 SL → 1.0800',
  targetId: POSITION_ID,
  stopLoss: '1.08',
};

type HistoryRequest = { symbol: string; timeframe: string; bars: number };

/** A shared bridge part for sessions built outside React. */
function createSharedPart(): SharedBridge {
  return { stores: createSharedBridgeStores(), startup: createBridgeStartup() };
}

function recordingSession(shared: SharedBridge, requests: HistoryRequest[]) {
  const workspace = createChartWorkspace();
  workspace.adapterRef.current = {
    requestHistory: (symbol: string, timeframe: string, bars: number) => {
      requests.push({ symbol, timeframe, bars });
      return Promise.resolve();
    },
  } as unknown as Mt5DataAdapter;
  return createBridgeSession({ shared, workspace });
}

export function readWorkspaceIsolation() {
  const firstWorkspace = createChartWorkspace();
  const secondWorkspace = createChartWorkspace();
  const alternateTool = CHART_TOOL_PLUGINS.find((plugin) => plugin.id !== DEFAULT_CHART_TOOL_ID);
  if (alternateTool === undefined) {
    throw new Error('chartWorkspaceHarness needs a second registered tool to tell two workspaces apart.');
  }
  firstWorkspace.selectChartTool(alternateTool.id);
  secondWorkspace.setPendingModification(HELD_DRAFT);
  return {
    firstTookItsTool: firstWorkspace.fieldStore.getState().activeChartToolId === alternateTool.id,
    secondKeptDefaultTool: secondWorkspace.fieldStore.getState().activeChartToolId === DEFAULT_CHART_TOOL_ID,
    firstHoldsNoDraft: firstWorkspace.fieldStore.getState().pendingModification === undefined,
    secondDraftSummary: secondWorkspace.fieldStore.getState().pendingModification?.summary ?? 'none',
  };
}

export function readLevelDragRecord() {
  const workspace = createChartWorkspace();
  workspace.applyPositionModify({ positionId: POSITION_ID, stopLoss: STOP_LOSS });
  const { pendingModification: draft, tradingSyncTick } = workspace.fieldStore.getState();
  return {
    tradingSyncTick,
    draftKind: draft?.kind ?? 'none',
    draftTargetId: draft?.targetId ?? 'none',
    draftHasStopLoss: draft?.stopLoss !== undefined,
    draftSummary: draft?.summary ?? 'none',
  };
}

export function readLevelDragDispatch() {
  const workspace = createChartWorkspace();
  const dispatchedKinds: PendingModification['kind'][] = [];
  const collectDraft = (draft: PendingModification) => dispatchedKinds.push(draft.kind);
  const dragStopLoss = () => workspace.applyPositionModify({ positionId: POSITION_ID, stopLoss: STOP_LOSS });
  dragStopLoss();
  workspace.dragModifyRef.current = { enabled: false, dispatch: collectDraft };
  dragStopLoss();
  workspace.dragModifyRef.current = { enabled: true, dispatch: collectDraft };
  dragStopLoss();
  return {
    dispatchedCount: dispatchedKinds.length,
    dispatchedKinds,
    tradingSyncTick: workspace.fieldStore.getState().tradingSyncTick,
  };
}

export function readBridgeSessionIsolation() {
  const shared = createSharedPart();
  const firstSession = createBridgeSession({ shared, workspace: createChartWorkspace() });
  const secondSession = createBridgeSession({ shared, workspace: createChartWorkspace() });
  firstSession.currentSymbol.current = SESSION_SYMBOL;
  firstSession.requestGeneration.current = SESSION_GENERATION;
  firstSession.setChartError('history unavailable');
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

export async function readBridgeSessionIntervalPick() {
  const shared = createSharedPart();
  const firstRequests: HistoryRequest[] = [];
  const secondRequests: HistoryRequest[] = [];
  const firstSession = recordingSession(shared, firstRequests);
  const secondSession = recordingSession(shared, secondRequests);
  firstSession.setStatus({ state: 'connected' });
  firstSession.setSnapshot({ ...firstSession.stores.market.getState().snapshot, symbol: SESSION_SYMBOL });
  await firstSession.actions.requestInterval(DEFAULT_TIMEFRAME);
  const [firstRequest] = firstRequests;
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

export async function readUnconnectedBridgeSessionPick() {
  const requests: HistoryRequest[] = [];
  const session = recordingSession(createSharedPart(), requests);
  session.setSnapshot({ ...session.stores.market.getState().snapshot, symbol: SESSION_SYMBOL });
  await session.actions.requestInterval(DEFAULT_TIMEFRAME);
  await session.actions.chooseSymbolByName(SESSION_SYMBOL);
  return {
    requestCount: requests.length,
    loadingTimeframe: session.loadingTimeframeRef.current ?? 'none',
    marketLoadingTimeframe: session.stores.market.getState().loadingTimeframe ?? 'none',
  };
}

export function readChartSettingsRecordIsolation() {
  const firstRecord = createChartSettingsRecord();
  const secondRecord = createChartSettingsRecord();
  firstRecord.fieldStore.setters.setChartId(RECORD_CHART_ID);
  firstRecord.fieldStore.setters.setState(settingsState(RECORD_SCOPE_KEY, undefined));
  return {
    firstChartId: firstRecord.fieldStore.getState().chartId ?? 'none',
    secondChartId: secondRecord.fieldStore.getState().chartId ?? 'none',
    firstScopeKey: firstRecord.fieldStore.getState().state?.scopeKey ?? 'none',
    secondHoldsNoState: secondRecord.fieldStore.getState().state === undefined,
  };
}

export function readChartSettingsRecordChartId() {
  return {
    namedChartId: createChartSettingsRecord(RECORD_CHART_ID).fieldStore.getState().chartId ?? 'none',
    unnamedChartId: createChartSettingsRecord().fieldStore.getState().chartId ?? 'none',
  };
}

export function readChartHistoryRecordIsolation() {
  const firstRecord = createChartHistoryRecord();
  const secondRecord = createChartHistoryRecord();
  const opened: ChartHistoryState = { drawings: [], settings: DEFAULT_CHART_SETTINGS };
  const alternateZone = TIME_ZONES.find((zone) => zone !== opened.settings.timeZone) ?? TIME_ZONES[0];
  firstRecord.histories.open(RECORD_SCOPE_KEY, opened);
  firstRecord.histories.record({ ...opened, settings: withTimeZone(opened.settings, alternateZone) });
  return {
    firstSteps: firstRecord.histories.steps(),
    secondSteps: secondRecord.histories.steps(),
    freshSteps: createChartHistoryRecord().histories.steps(),
  };
}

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

export function readOpenChartIsolation() {
  const shared = createSharedPart();
  const firstChart = createOpenChart({ shared, key: 'open-chart-one' });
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
  store.setters.setActiveKey('open-chart-missing');
  let unknownKeyError = 'no error';
  try {
    activeChartOf(store.getState());
  } catch (error: unknown) {
    unknownKeyError = error instanceof Error ? error.message : 'not an error';
  }
  return { followedSecondChart, unknownKeyError };
}
