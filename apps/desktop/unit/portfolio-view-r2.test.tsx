// @vitest-environment jsdom
import { Profiler, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { BridgeSessionScope } from '../src/features/bridge/BridgeSessionProvider';
import { createSharedBridgeStores, type BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../src/features/bridge/bridgeStartup';
import { ChartWorkspaceScope } from '../src/features/chart/ChartWorkspaceProvider';
import { ExecutionProvider } from '../src/features/execution/ExecutionProvider';
import { OpenChartsScope } from '../src/features/open-charts/OpenChartsProvider';
import { activeChartOf, createOpenChartsStore } from '../src/features/open-charts/openChartsStore';
import { PortfolioView } from '../src/features/portfolio/PortfolioView';
import type { AccountSnapshot, MarketSnapshot, OpenPosition, PortfolioSnapshot } from '../src/shared/bridge/types';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';

/** The account the bridge published; three currency digits so the money proves both selected fields were read. */
const ACCOUNT: AccountSnapshot = {
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currency: 'USD',
  currencyDigits: 3,
  balance: '10000.00',
  equity: '10000.00',
  margin: '0.00',
  freeMargin: '10000.00',
  marginLevel: '0.00',
  leverage: 100,
  marginMode: 2,
  tradeAllowed: true,
  expertAllowed: true,
};

/** The one open position the card lists: a long EURUSD whose profit needs the account's precision. */
const POSITION: OpenPosition = {
  ticket: '9001',
  positionId: '9001',
  symbol: 'EURUSD',
  timeMs: 1_700_000_000_000,
  magic: '0',
  side: 'buy',
  volume: '0.50000000',
  priceOpen: '1.08000',
  priceCurrent: '1.08500',
  profit: '12.3456',
  swap: '',
  stopLoss: null,
  takeProfit: null,
};

/** The snapshot of the account above holding that position. */
const PORTFOLIO: PortfolioSnapshot = {
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  capturedAtMs: 1_700_000_000_000,
  positions: [POSITION],
  orders: [],
};

/** The chart the window follows: the row's symbol, so the reversal it offers is not disabled by the chart. */
const CHART_SNAPSHOT: MarketSnapshot = { complete: true, symbol: 'EURUSD', timeframe: 'M15', candles: [] };

/** One mounted window of the portfolio panel: the shared bridge stores its session reads and the market. */
interface PortfolioWindow {
  readonly account: BridgeSessionStores['account'];
  readonly portfolio: BridgeSessionStores['portfolio'];
  readonly market: BridgeSessionStores['market'];
  /** The providers around `content`; the window's one open chart serves as the session and the workspace. */
  tree(content: ReactNode): ReactNode;
}

afterEach(cleanup);

/** The providers the panel renders inside, on the one chart the window has open. */
function createWindow(): PortfolioWindow {
  const shared = { stores: createSharedBridgeStores(), startup: createBridgeStartup() };
  const openCharts = createOpenChartsStore(shared);
  const chart = activeChartOf(openCharts.getState());
  return {
    account: shared.stores.account,
    portfolio: shared.stores.portfolio,
    market: chart.session.stores.market,
    tree: (content) => (
      <OpenChartsScope store={openCharts}>
        <BridgeSessionScope session={chart.session}>
          <ChartWorkspaceScope workspace={chart.workspace}>
            <ErrorNotificationsProvider>
              <ExecutionProvider>{content}</ExecutionProvider>
            </ErrorNotificationsProvider>
          </ChartWorkspaceScope>
        </BridgeSessionScope>
      </OpenChartsScope>
    ),
  };
}

/** The window holding an account, a portfolio with one position and that position's chart symbol. */
function openPositionWindow(): PortfolioWindow {
  const page = createWindow();
  page.account.setField('account', ACCOUNT);
  page.portfolio.setField('portfolio', PORTFOLIO);
  page.market.setField('snapshot', CHART_SNAPSHOT);
  return page;
}

test('renders the position with the account currency and precision and both row actions enabled', () => {
  const page = openPositionWindow();
  render(page.tree(<PortfolioView />));

  expect(screen.getByRole('region', { name: 'Open positions' })).toBeTruthy();
  expect(screen.getByText('1 position')).toBeTruthy();
  // Three digits of USD: 12.3456 is '12.346 USD', while without the selection it is '12.35'.
  expect(screen.getByText('12.346 USD')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Close' })).toHaveProperty('disabled', false);
  expect(screen.getByRole('button', { name: 'Reverse' })).toHaveProperty('disabled', false);
});

test('a window without an account snapshot lists the position locked and its money without a currency', () => {
  const page = createWindow();
  page.portfolio.setField('portfolio', PORTFOLIO);
  render(page.tree(<PortfolioView />));

  expect(screen.getByText('12.35')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Close' })).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: 'Reverse' })).toHaveProperty('disabled', true);
});

test('a change of the account currency and precision re-renders the money the card shows', () => {
  const page = openPositionWindow();
  render(page.tree(<PortfolioView />));

  act(() => {
    page.account.setField('account', { ...ACCOUNT, currency: 'EUR', currencyDigits: 2 });
  });

  expect(screen.getByText('12.35 EUR')).toBeTruthy();
});

test('an account update outside the selected fields does not render the card again', () => {
  const page = openPositionWindow();
  const commits: string[] = [];
  render(
    page.tree(
      <Profiler
        id="portfolio-view"
        onRender={(id) => {
          commits.push(id);
        }}
      >
        <PortfolioView />
      </Profiler>,
    ),
  );
  expect(commits).toHaveLength(1);

  act(() => {
    page.account.setField('account', { ...ACCOUNT, equity: '9999.00' });
  });
  expect(commits).toHaveLength(1);

  act(() => {
    page.account.setField('account', { ...ACCOUNT, accountLogin: '60000000' });
  });
  expect(commits).toHaveLength(2);
});

test('no portfolio snapshot renders nothing at all: the card never mounts', () => {
  const page = createWindow();
  page.account.setField('account', ACCOUNT);
  render(page.tree(<PortfolioView />));

  expect(screen.queryByRole('region', { name: 'Open positions' })).toBeNull();
  expect(document.body.textContent).toBe('');
});

test('the server snapshot of a window without a portfolio snapshot is the empty markup', () => {
  const page = createWindow();

  expect(renderToString(page.tree(<PortfolioView />))).toBe('');
});

test('the card leaves the screen when the portfolio snapshot is cleared', () => {
  const page = openPositionWindow();
  render(page.tree(<PortfolioView />));
  expect(screen.getByText('1 position')).toBeTruthy();

  act(() => {
    page.portfolio.setField('portfolio', undefined);
  });

  expect(screen.queryByRole('region', { name: 'Open positions' })).toBeNull();
  expect(document.body.textContent).toBe('');
});
