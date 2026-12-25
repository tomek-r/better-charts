import type { BridgeStatus, MarketSnapshot, PortfolioSnapshot, QuoteSnapshot } from '../../src/shared/bridge/types';
import type { AccountRefs } from '../../src/features/bridge/bridgeEventTypes';
import { createBridgeSessionStores, createSharedBridgeStores } from '../../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../../src/features/bridge/bridgeStartup';
import { createSharedBridgeHandlers, type SharedBridgeRun } from '../../src/features/bridge/sharedBridgeHandlers';
import { DEMO_ACCOUNT } from './demoAccount';

const CONNECTED_STATUS: BridgeStatus = { state: 'connected', message: 'Bridge connected.' };
const DISCONNECTED_STATUS: BridgeStatus = { state: 'disconnected', message: 'Bridge disconnected.' };
const OWN_PORTFOLIO_MS = 1000;
const FOREIGN_ACCOUNT_LOGIN = '009999';
const FOREIGN_PORTFOLIO_MS = 2000;
const QUOTE_TIME_MS = 1000;
const QUOTE_SYMBOL = 'EURUSD';
const QUOTE_BASE = { symbol: QUOTE_SYMBOL, timeMs: QUOTE_TIME_MS, volume: 10, volumeReal: '0', flags: 0 };

function snapshotOf(symbol: string): MarketSnapshot {
  return { symbol, timeframe: 'M5', complete: true, candles: [] };
}

function quoteOf(bid: string, ask: string): QuoteSnapshot {
  return { ...QUOTE_BASE, bid, ask, last: bid };
}

function portfolioOf(accountLogin: string, capturedAtMs: number): PortfolioSnapshot {
  return { accountLogin, capturedAtMs, positions: [], orders: [] };
}

/** The shared handlers over fresh shared stores, plus a read of what the shared stream has kept. */
function createSharedBridgeRig() {
  const stores = createSharedBridgeStores();
  const run: SharedBridgeRun = { disposed: false, bridgeState: 'disconnected' };
  const accountRefs: AccountRefs = {
    accountLoginRef: { current: undefined },
    brokerServerRef: { current: undefined },
  };
  const bridgeEvents = createSharedBridgeHandlers({ run, stores, accountRefs });
  const readSession = () => ({
    portfolioMs: stores.portfolio.getState().portfolio?.capturedAtMs ?? null,
    accountLogin: accountRefs.accountLoginRef.current ?? null,
    brokerServer: accountRefs.brokerServerRef.current ?? null,
  });
  return { stores, bridgeEvents, readSession };
}

/** The shared startup plus a log of the symbols it hands to the charts that joined its reads. */
function createHandOverLog() {
  const startup = createBridgeStartup();
  const handed: string[] = [];
  const joinChartRead = (read: Promise<string>) => startup.join(read, (symbol) => handed.push(symbol));
  return { startup, handed, joinChartRead };
}

/** A waiter from before any settle and one from after them all: the first answer has to stand. */
export async function readStartupAnswers(settles: boolean[]): Promise<boolean[]> {
  const startup = createBridgeStartup();
  const waitingBeforeAnySettle = startup.settled;
  for (const runtimeAvailable of settles) {
    startup.settle(runtimeAvailable);
  }
  return Promise.all([waitingBeforeAnySettle, startup.settled]);
}

/** Both charts join before settle, so both hand-overs happen while settle still runs, before any render. */
export async function readStartupHandOvers(): Promise<{ handedAtSettle: number; handed: string[] }> {
  const { startup, handed } = createHandOverLog();
  startup.join(Promise.resolve('EURUSD'), (symbol) => handed.push(`first:${symbol}`));
  startup.join(Promise.resolve('NAS100'), (symbol) => handed.push(`second:${symbol}`));
  await startup.joinedReads();
  startup.settle(true);
  return { handedAtSettle: handed.length, handed };
}

export async function readLateJoinHandOver(): Promise<string[]> {
  const { startup, handed, joinChartRead } = createHandOverLog();
  startup.settle(true);
  joinChartRead(Promise.resolve('NAS100'));
  await startup.joinedReads();
  return handed;
}

/** A read that failed still counts as answered for `joinedReads`, so it holds nothing up. */
export async function readFailedReadHandOver(): Promise<string[]> {
  const { startup, handed, joinChartRead } = createHandOverLog();
  joinChartRead(Promise.reject(new Error('the chart state could not be read')));
  joinChartRead(Promise.resolve('EURUSD'));
  await startup.joinedReads();
  startup.settle(true);
  return handed;
}

export async function readUnavailableHandOver(): Promise<string[]> {
  const { startup, handed, joinChartRead } = createHandOverLog();
  joinChartRead(Promise.resolve('EURUSD'));
  await startup.joinedReads();
  startup.settle(false);
  joinChartRead(Promise.resolve('NAS100'));
  await startup.joinedReads();
  return handed;
}

export async function readLeftChartHandOver(): Promise<string[]> {
  const { startup, handed, joinChartRead } = createHandOverLog();
  const leave = joinChartRead(Promise.resolve('EURUSD'));
  joinChartRead(Promise.resolve('NAS100'));
  await startup.joinedReads();
  leave();
  startup.settle(true);
  return handed;
}

export function readSessionStoreIsolation() {
  const shared = createSharedBridgeStores();
  const firstChart = createBridgeSessionStores(shared);
  const secondChart = createBridgeSessionStores(shared);
  shared.account.setters.setAccount(DEMO_ACCOUNT);
  firstChart.market.setters.setSnapshot(snapshotOf('EURUSD'));
  secondChart.market.setters.setSnapshot(snapshotOf('GBPUSD'));
  firstChart.quote.setters.setQuote(quoteOf('1.0852', '1.0854'));
  secondChart.quote.setters.setQuote(quoteOf('1.0856', '1.0858'));
  return {
    firstAccount: firstChart.account.getState().account?.accountLogin ?? null,
    secondAccount: secondChart.account.getState().account?.accountLogin ?? null,
    firstSymbol: firstChart.market.getState().snapshot.symbol ?? null,
    secondSymbol: secondChart.market.getState().snapshot.symbol ?? null,
    firstBid: firstChart.quote.getState().quote?.bid ?? null,
    secondBid: secondChart.quote.getState().quote?.bid ?? null,
  };
}

export function readPortfolioOwnership() {
  const { stores, bridgeEvents } = createSharedBridgeRig();
  bridgeEvents.onAccountSnapshot({ payload: DEMO_ACCOUNT });
  bridgeEvents.onPortfolioSnapshot({ payload: portfolioOf(FOREIGN_ACCOUNT_LOGIN, FOREIGN_PORTFOLIO_MS) });
  const foreignPortfolioMs = stores.portfolio.getState().portfolio?.capturedAtMs ?? null;
  bridgeEvents.onPortfolioSnapshot({ payload: portfolioOf(DEMO_ACCOUNT.accountLogin, OWN_PORTFOLIO_MS) });
  return { foreignPortfolioMs, ownPortfolioMs: stores.portfolio.getState().portfolio?.capturedAtMs ?? null };
}

export function readDisconnectClearing() {
  const { bridgeEvents, readSession } = createSharedBridgeRig();
  bridgeEvents.onBridgeStatus({ payload: CONNECTED_STATUS });
  bridgeEvents.onAccountSnapshot({ payload: DEMO_ACCOUNT });
  bridgeEvents.onPortfolioSnapshot({ payload: portfolioOf(DEMO_ACCOUNT.accountLogin, OWN_PORTFOLIO_MS) });
  const connected = readSession();
  bridgeEvents.onBridgeStatus({ payload: DISCONNECTED_STATUS });
  return { connected, disconnected: readSession() };
}

export function readUnchangedAccountStorage() {
  const { stores, bridgeEvents } = createSharedBridgeRig();
  bridgeEvents.onAccountSnapshot({ payload: DEMO_ACCOUNT });
  const storedAccount = stores.account.getState().account;
  bridgeEvents.onAccountSnapshot({ payload: { ...DEMO_ACCOUNT } });
  return {
    sameAccountObject: stores.account.getState().account === storedAccount,
    accountLogin: storedAccount?.accountLogin ?? null,
  };
}
