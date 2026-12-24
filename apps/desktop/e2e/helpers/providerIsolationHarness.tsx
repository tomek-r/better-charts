import { Profiler, useRef, useState, type ProfilerOnRenderCallback } from 'react';
import { createRoot } from 'react-dom/client';
import { useStore } from 'zustand';
import { ErrorNotificationsProvider } from '../../src/shared/ui/notification/ErrorNotifications';
import type { ReactNode } from 'react';
import { AppHeaderView } from '../../src/features/app-header/AppHeaderView';
import { AccountBadge } from '../../src/features/account-badge/AccountBadge';
import {
  SideDrawerProvider,
  useSideDrawerActions,
  useSideDrawerOpen,
} from '../../src/features/side-drawers/SideDrawerProvider';
import {
  useBridgeSessionRuntime,
  useBridgeSessionLifecycleRuntime,
  BridgeSessionProvider,
} from '../../src/features/bridge/BridgeSessionProvider';
import { SharedBridgeProvider, useSharedBridge } from '../../src/features/bridge/SharedBridgeProvider';
import {
  useBridgeAccount,
  useBridgeConnectionSelector,
  useBridgeMarket,
  useBridgeMarketSelector,
  useBridgeQuote,
  useBridgePortfolio,
  useTauriAvailable,
} from '../../src/features/bridge/bridgeSelectors';
import { BridgeAwaitingScreen, useAwaitingBridgeData } from '../../src/features/settings/setup/BridgeAwaitingScreen';
import type { WaitCopy } from '../../src/features/settings/setup/BridgeAwaitingScreen';
import { BridgeScreen } from '../../src/features/settings/setup/BridgeScreen';
import { ChartWorkspaceProvider, useChartResources } from '../../src/features/chart/ChartWorkspaceProvider';
import { ChartSettingsDialogHost } from '../../src/features/chart/chartSettings/dialog/ChartSettingsDialogHost';
import { ChartTitle } from '../../src/features/chart/header/ChartTitle';
import { ChartQuotes } from '../../src/features/chart/header/ChartQuotes';
import { ChartCanvas } from '../../src/features/chart/ChartCanvas';
import { ChartTimeframes } from '../../src/features/chart/timeframes/ChartTimeframes';
import { ActiveChartScope, OpenChartsScope } from '../../src/features/open-charts/OpenChartsProvider';
import { createOpenChartsStore } from '../../src/features/open-charts/openChartsStore';
import { DrawingToolSettingsProvider } from '../../src/features/tools/DrawingContextProvider';
import { ExecutionProvider } from '../../src/features/execution/ExecutionProvider';
import type { AccountSnapshot, BrokerSymbol, QuoteSnapshot, RiskPreview } from '../../src/shared/bridge/types';
import { OrderTicketProvider } from '../../src/features/order-ticket/OrderTicketProvider';
import { useOrderTicketActions, useOrderTicketStores } from '../../src/features/order-ticket/draft/orderTicketContext';
import { useOrderTicketAction } from '../../src/features/order-ticket/submit/useOrderTicketAction';
import { OrderTicketPricing } from '../../src/features/order-ticket/pricing/OrderTicketPricing';
import { OrderTicketTickValue } from '../../src/features/order-ticket/sizing/OrderTicketTickValue';
import { OrderTicketSizing } from '../../src/features/order-ticket/sizing/OrderTicketSizing';
import { OrderTicketExits } from '../../src/features/order-ticket/exits/OrderTicketExits';
import { OrderTicketReviewAction } from '../../src/features/order-ticket/review/OrderTicketReviewAction';
import { OrderTicketQuotes } from '../../src/features/order-ticket/quotes/OrderTicketQuotes';
import { OrderTicketExtraSettings } from '../../src/features/order-ticket/exits/OrderTicketExtraSettings';
import { SymbolSearchView } from '../../src/features/symbol-search/SymbolSearchView';
import { SymbolSearchProvider } from '../../src/features/symbol-search/SymbolSearchProvider';
import { AppSettingsProvider, useAppSettingsView } from '../../src/features/settings/AppSettingsProvider';
import { DEMO_ACCOUNT } from './demoAccount';

interface ProviderHarnessWindow extends Window {
  __providerProbeCounts: Record<string, number>;
  __resetProviderProbeCounts: () => void;
  /** The broker clock the spec derived, so the page and the spec read the same value. */
  __stubNow: number;
}

const getHarnessWindow = () => window as unknown as ProviderHarnessWindow;

/** The harness's broker clock plus `offsetMs`. */
const stubNowMs = (offsetMs = 0) => getHarnessWindow().__stubNow + offsetMs;

const recordRender: ProfilerOnRenderCallback = (id) => {
  const counts = getHarnessWindow().__providerProbeCounts;
  counts[id] = (counts[id] ?? 0) + 1;
};

function Probe({ children, id }: { children: ReactNode; id: string }) {
  return (
    <Profiler id={id} onRender={recordRender}>
      {children}
    </Profiler>
  );
}

function MarketProbe() {
  const { snapshot, latestCandle } = useBridgeMarket();
  const quote = useBridgeQuote();
  return (
    <>
      <output data-testid="probe-market">{quote?.bid ?? snapshot.symbol}</output>
      <output data-testid="probe-candle-close">{latestCandle?.close ?? snapshot.candles[0]?.close}</output>
    </>
  );
}

function ChartHeaderProbes() {
  const tauriAvailable = useTauriAvailable();
  return (
    <div data-testid="probe-chart-header">
      <Probe id="chart-title">
        <ChartTitle />
      </Probe>
      <Probe id="chart-quotes">
        <ChartQuotes />
      </Probe>
      <Probe id="chart-timeframes">
        <ChartTimeframes />
      </Probe>
      {/* The canvas reads the setup flow to know whether a reconnect loader may show. */}
      <AppSettingsProvider tauriAvailable={tauriAvailable}>
        <Probe id="chart-canvas">
          <ChartSettingsDialogHost>
            <ChartCanvas />
          </ChartSettingsDialogHost>
        </Probe>
      </AppSettingsProvider>
    </div>
  );
}

type SessionSummaryInput = Pick<
  ReturnType<typeof useBridgeSessionRuntime>,
  'status' | 'tauriAvailable' | 'snapshot' | 'latestCandle' | 'account' | 'portfolio'
>;

/** The session fields both bridge probes expose, joined for text assertions; `bid` sits after the candle when given. */
const summarizeSession = (session: SessionSummaryInput, bid?: string) =>
  [
    session.status.state,
    String(session.tauriAvailable),
    session.snapshot.symbol ?? '',
    session.latestCandle?.close ?? '',
    ...(bid === undefined ? [] : [bid]),
    session.account?.balance ?? '',
    String(session.portfolio?.capturedAtMs ?? ''),
  ].join('|');

function BridgeRuntimeProbe() {
  const session = useBridgeSessionRuntime();
  return <output data-testid="probe-bridge-runtime">{summarizeSession(session, session.quote?.bid ?? '')}</output>;
}

function BridgeLifecycleRuntimeProbe() {
  const session = useBridgeSessionLifecycleRuntime();
  return <output data-testid="probe-bridge-lifecycle-runtime">{summarizeSession(session)}</output>;
}

function AccountProbe() {
  const account = useBridgeAccount();
  return <output data-testid="probe-account">{account?.balance ?? 'none'}</output>;
}

/** The heartbeat stamp the bridge moves on every status update, so the spec can wait for one to land. */
function BridgeHeartbeatProbe() {
  const lastHeartbeat = useBridgeConnectionSelector(({ status }) => status.lastHeartbeat);
  return <output data-testid="probe-heartbeat">{String(lastHeartbeat ?? 'none')}</output>;
}

function PortfolioProbe() {
  const portfolio = useBridgePortfolio();
  return <output data-testid="probe-portfolio">{portfolio?.capturedAtMs ?? 'none'}</output>;
}

function SecondaryBridgeProbes() {
  const quote = useBridgeQuote();
  const account = useBridgeAccount();
  const portfolio = useBridgePortfolio();
  const market = useBridgeMarket();
  return (
    <div data-testid="secondary-bridge-probes">
      <output data-testid="secondary-quote">{quote?.bid ?? 'none'}</output>
      <output data-testid="secondary-account">{account?.balance ?? 'none'}</output>
      <output data-testid="secondary-portfolio">{portfolio?.capturedAtMs ?? 'none'}</output>
      <output data-testid="secondary-market">{market.snapshot.symbol ?? 'none'}</output>
    </div>
  );
}

function SettingsProbe() {
  const settings = useAppSettingsView();
  return <output data-testid="probe-settings">{settings.settings?.mt5BridgeSettings.address ?? 'loading'}</output>;
}

function ChartResourcesProbe() {
  useChartResources();
  return <output data-testid="probe-chart-resources">resources</output>;
}

/** The pricing consumer and the draft entry it shows: quote presence and price edits both rerender it. */
function TicketEditProbe() {
  const stores = useOrderTicketStores();
  const entry = useStore(stores.draft, (state) => state.entry);
  return (
    <>
      <OrderTicketPricing />
      <output data-testid="probe-ticket-edit">{entry}</output>
    </>
  );
}

function PanelProbe() {
  const panelOpen = useSideDrawerOpen('tradePanel');
  return <output data-testid="probe-panel">{String(panelOpen)}</output>;
}

/** The account-environment badge consumer: its testid keeps the spec's existing probe key. */
function EnvironmentBadgeProbe() {
  const symbol = useBridgeMarketSelector((market) => market.snapshot.symbol);
  return (
    <output data-testid="probe-ticket-header">
      {symbol ?? '—'}|<AccountBadge />
    </output>
  );
}

function BridgeControls() {
  const session = useBridgeSessionRuntime();
  const heartbeatStamps = useRef(0);
  const updateQuote = () => {
    const quote: QuoteSnapshot = {
      symbol: 'EURUSD',
      timeMs: stubNowMs(1000),
      bid: '1.0852',
      ask: '1.0854',
      last: '1.0852',
      volume: 10,
      volumeReal: '0',
      flags: 0,
    };
    session.setQuote(quote);
  };
  const moveQuote = () => {
    session.setQuote((quote) =>
      quote
        ? { ...quote, bid: (Number(quote.bid) + 0.0001).toFixed(5), ask: (Number(quote.ask) + 0.0001).toFixed(5) }
        : quote,
    );
  };
  const setAccount = (next: Partial<AccountSnapshot> = {}) => {
    session.setAccount({ ...DEMO_ACCOUNT, ...next });
  };
  const setPortfolio = () => {
    session.setPortfolio({ accountLogin: '001234', capturedAtMs: stubNowMs(1000), positions: [], orders: [] });
  };
  const updateCandle = () => {
    session.setLatestCandle((candle) => (candle ? { ...candle, close: '1.0852' } : candle));
  };
  const setBridgeStatus = () => session.setStatus({ state: 'connected', message: 'Harness bridge is connected.' });
  // A heartbeat keeps the state the bridge reports and only moves its stamp, as the live bridge does.
  const refreshHeartbeat = () => {
    heartbeatStamps.current += 1;
    const lastHeartbeat = heartbeatStamps.current;
    session.setStatus((status) => ({ ...status, lastHeartbeat }));
  };
  const loadedCandle = {
    timeMs: stubNowMs(),
    open: '1.0846',
    high: '1.0860',
    low: '1.0840',
    close: '1.0850',
    tickVolume: 10,
    spread: 2,
    realVolume: 0,
  };
  const loadCandle = () => {
    session.setSnapshot({
      symbol: 'EURUSD',
      timeframe: 'M5',
      complete: true,
      candles: [loadedCandle],
    });
    session.setLatestCandle(loadedCandle);
  };
  return (
    <div data-testid="provider-probe-ready">
      <button type="button" onClick={updateQuote}>
        Update quote
      </button>
      <button type="button" onClick={setBridgeStatus}>
        Set test bridge status
      </button>
      <button type="button" onClick={refreshHeartbeat}>
        Refresh bridge heartbeat
      </button>
      <button type="button" onClick={() => session.setTauriAvailable(false)}>
        Mark Tauri unavailable
      </button>
      <button type="button" onClick={moveQuote}>
        Move quote
      </button>
      <button type="button" onClick={updateCandle}>
        Update candle
      </button>
      <button type="button" onClick={loadCandle}>
        Load candle
      </button>
      <button type="button" onClick={() => setAccount()}>
        Set test account
      </button>
      <button
        type="button"
        onClick={() => session.setAccount((account) => (account ? { ...account, balance: '2000.00' } : undefined))}
      >
        Update balance
      </button>
      <button type="button" onClick={() => setAccount({ currency: 'EUR' })}>
        Set EUR account
      </button>
      <button type="button" onClick={() => setAccount({ accountTradeMode: 2, accountTradeModeName: 'real' })}>
        Set real account
      </button>
      <button type="button" onClick={setPortfolio}>
        Set test portfolio
      </button>
    </div>
  );
}

function TicketControls() {
  const bridge = useBridgeSessionRuntime();
  const stores = useOrderTicketStores();
  const actions = useOrderTicketActions();
  const ticket = stores.setters.draft;
  const broker = stores.setters.broker;
  const configureActionGate = () => {
    const instrument: BrokerSymbol = {
      symbol: 'EURUSD',
      description: 'Euro vs US Dollar',
      digits: 5,
      tickSize: '0.00001',
      pointSize: '0.00001',
      contractSize: '100000',
      volumeMin: '0.01',
      volumeMax: '100',
      volumeStep: '0.01',
      stopsLevel: 0,
      freezeLevel: 0,
      fillingMode: 0,
      orderMode: 0,
      expirationMode: 0,
      tradeExecution: 0,
      tradeMode: 0,
    };
    bridge.setStatus({ state: 'connected', message: 'Harness bridge is connected.' });
    bridge.setSnapshot({ symbol: 'EURUSD', timeframe: 'M5', complete: true, candles: [] });
    bridge.setInstrument(instrument);
    bridge.setAccount(DEMO_ACCOUNT);
    bridge.setQuote({
      symbol: 'EURUSD',
      timeMs: stubNowMs(1000),
      bid: '1.0850',
      ask: '1.0852',
      last: '1.0850',
      volume: 10,
      volumeReal: '0',
      flags: 0,
    });
    ticket.setStagedOnChart(true);
    ticket.setRiskSide('buy');
    ticket.setEntry('1.0850');
    ticket.setUnitsMode('units');
    ticket.setSlOn(false);
    ticket.setOrderVolume('1');
  };
  const configureExitPreview = () => {
    configureActionGate();
    ticket.setSlOn(true);
    ticket.setTpOn(true);
    ticket.setStopLoss('1.0840');
    ticket.setTakeProfit('1.0860');
    ticket.setUnitsMode('money');
    ticket.setDraftVersion(7);
    const preview: RiskPreview = {
      symbol: 'EURUSD',
      side: 'buy',
      draftVersion: 7,
      entry: '1.0850',
      stopLoss: '1.0840',
      takeProfit: '1.0860',
      riskBudget: '100',
      volume: '1',
      estimatedRisk: '50',
      estimatedReward: '100',
      estimatedMargin: '100',
      currency: 'USD',
      quotedAtMs: stubNowMs(1000),
    };
    broker.setRiskPreview(preview);
    broker.setRiskProjection(preview);
  };
  return (
    <>
      <button type="button" onClick={() => ticket.setEntry('1.2345')}>
        Edit ticket
      </button>
      <button type="button" onClick={() => actions.applyUnitsMode('money')}>
        Use money sizing
      </button>
      <button type="button" onClick={configureActionGate}>
        Prepare action gate
      </button>
      <button type="button" onClick={() => ticket.setEntry('1.0851')}>
        Change action entry
      </button>
      <button type="button" onClick={() => ticket.setTimeInForce('ioc')}>
        Change action time in force
      </button>
      <button type="button" onClick={() => ticket.setOrderVolume('0')}>
        Invalidate action volume
      </button>
      <button type="button" onClick={() => bridge.setAccount(undefined)}>
        Remove action account
      </button>
      <button
        type="button"
        onClick={() => bridge.setStatus({ state: 'disconnected', message: 'Harness disconnected.' })}
      >
        Disconnect action bridge
      </button>
      <button
        type="button"
        onClick={() =>
          bridge.setStatus({
            state: 'connected',
            message: 'Harness bridge is connected.',
            marketSession: { symbol: 'EURUSD', isOpen: false, tradeMode: 0, serverTimeMs: stubNowMs(1000) },
          })
        }
      >
        Close action market
      </button>
      <button type="button" onClick={() => ticket.setRiskSide('sell')}>
        Change action side
      </button>
      <button type="button" onClick={() => broker.setOrderCheckLoading(true)}>
        Load action check
      </button>
      <button type="button" onClick={() => ticket.setDraftVersion((version) => version + 1)}>
        Advance ticket version
      </button>
      <button type="button" onClick={configureExitPreview}>
        Prepare exit preview
      </button>
    </>
  );
}

function TicketActionProbe() {
  const action = useOrderTicketAction();
  return (
    <output data-testid="probe-ticket-action">
      {String(action.canCheckOrder)}|{String(action.orderCheckLoading)}|{action.side}
    </output>
  );
}

function PanelControls() {
  const { toggleDrawer } = useSideDrawerActions();
  return (
    <button type="button" onClick={() => toggleDrawer('tradePanel')}>
      Toggle panel
    </button>
  );
}

function SettingsControls() {
  const settings = useAppSettingsView();
  const saveSettings = () => {
    if (settings.settings) {
      settings.saved({
        ...settings.settings,
        mt5BridgeSettings: { ...settings.settings.mt5BridgeSettings, address: '127.0.0.1:9911' },
      });
    }
  };
  return (
    <button type="button" onClick={saveSettings}>
      Save settings state
    </button>
  );
}

/** The copy the probe's screen says: the harness hides the blurred screens, so only their renders are observed. */
const AWAITING_PROBE_COPY: WaitCopy = {
  title: 'Loading market data',
  hint: 'The harness bridge has not sent its data yet.',
};

/** The awaiting screen as the app mounts it: its own measurement of the wait, so its renders are real. */
function AwaitingScreenProbe() {
  const { screenShown } = useAwaitingBridgeData();
  return <BridgeAwaitingScreen copy={screenShown ? AWAITING_PROBE_COPY : undefined} />;
}

function HeaderProbes() {
  const tauriAvailable = useTauriAvailable();
  return (
    <AppSettingsProvider tauriAvailable={tauriAvailable}>
      <Probe id="header">
        <AppHeaderView />
      </Probe>
      <Probe id="settings">
        <SettingsProbe />
      </Probe>
      <SettingsControls />
      {/* The blurred screens are fixed full-window overlays that take the pointer events, so the harness
          keeps them off the layout: they still commit, and their renders still count. */}
      <div data-testid="blurred-screens" style={{ display: 'none' }}>
        <Probe id="bridge-screen">
          <BridgeScreen />
        </Probe>
        <Probe id="bridge-awaiting">
          <AwaitingScreenProbe />
        </Probe>
      </div>
    </AppSettingsProvider>
  );
}

/**
 * The open charts the second workspace reads its chart from: one store for the lifetime of the tree, made out of
 * that tree's own shared bridge, so a probe sees the workspace, session and settings of the active chart. It
 * nests neither ExecutionProvider nor AppSettingsProvider, which would change what the probes under it read.
 */
function WorkspaceOpenCharts({ children }: { children: ReactNode }) {
  const shared = useSharedBridge();
  const [openCharts] = useState(() => createOpenChartsStore(shared));
  return (
    <OpenChartsScope store={openCharts}>
      <ActiveChartScope>{children}</ActiveChartScope>
    </OpenChartsScope>
  );
}

/** Each workspace is a separate app with its own shared bridge part, so nothing one sees reaches the other. */
function WorkspaceProbes() {
  return (
    <>
      <SharedBridgeProvider>
        <DrawingToolSettingsProvider>
          <ChartWorkspaceProvider>
            <BridgeSessionProvider>
              <Probe id="secondary-market">
                <SecondaryBridgeProbes />
              </Probe>
            </BridgeSessionProvider>
          </ChartWorkspaceProvider>
        </DrawingToolSettingsProvider>
      </SharedBridgeProvider>
      <SharedBridgeProvider>
        <DrawingToolSettingsProvider>
          <WorkspaceOpenCharts>
            <SymbolSearchProvider>
              <HeaderProbes />
              <SymbolSearchView />
            </SymbolSearchProvider>
            <Probe id="bridge-runtime">
              <BridgeRuntimeProbe />
            </Probe>
            <Probe id="bridge-lifecycle-runtime">
              <BridgeLifecycleRuntimeProbe />
            </Probe>
            <Probe id="market">
              <MarketProbe />
            </Probe>
            <BridgeHeartbeatProbe />
            <ChartHeaderProbes />
            <Probe id="account">
              <AccountProbe />
            </Probe>
            <Probe id="portfolio">
              <PortfolioProbe />
            </Probe>
            <Probe id="chart-resources">
              <ChartResourcesProbe />
            </Probe>
            <ExecutionProvider>
              <OrderTicketProvider>
                <Probe id="ticket-header">
                  <EnvironmentBadgeProbe />
                </Probe>
                <Probe id="ticket-edit">
                  <TicketEditProbe />
                </Probe>
                <Probe id="ticket-quotes">
                  <OrderTicketQuotes />
                </Probe>
                <Probe id="ticket-extra-settings">
                  <OrderTicketExtraSettings />
                </Probe>
                <Probe id="ticket-sizing">
                  <OrderTicketSizing />
                </Probe>
                <Probe id="ticket-tick-value">
                  <OrderTicketTickValue />
                </Probe>
                <Probe id="ticket-exits">
                  <OrderTicketExits />
                </Probe>
                <Probe id="ticket-action">
                  <TicketActionProbe />
                  <OrderTicketReviewAction />
                </Probe>
                <TicketControls />
              </OrderTicketProvider>
            </ExecutionProvider>
            <Probe id="panel">
              <PanelProbe />
            </Probe>
            <PanelControls />
            <BridgeControls />
          </WorkspaceOpenCharts>
        </DrawingToolSettingsProvider>
      </SharedBridgeProvider>
    </>
  );
}

export function mountProviderIsolationHarness(container: HTMLElement): void {
  const target = getHarnessWindow();
  target.__providerProbeCounts = {};
  target.__resetProviderProbeCounts = () => {
    target.__providerProbeCounts = {};
  };

  createRoot(container).render(
    <ErrorNotificationsProvider>
      <SideDrawerProvider>
        <WorkspaceProbes />
      </SideDrawerProvider>
    </ErrorNotificationsProvider>,
  );
}
