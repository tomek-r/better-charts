import type { BridgeStatus, MarketSnapshot, PortfolioSnapshot, QuoteSnapshot } from '../../src/shared/bridge/types';
import type { AccountRefs } from '../../src/features/bridge/bridgeEventTypes';
import {
  createBridgeSessionStores,
  createSharedBridgeStores,
  type SharedBridgeStores,
} from '../../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../../src/features/bridge/bridgeStartup';
import { createSharedBridgeHandlers, type SharedBridgeRun } from '../../src/features/bridge/sharedBridgeHandlers';
import { DEMO_ACCOUNT } from './demoAccount';

const CONNECTED_STATUS: BridgeStatus = { state: 'connected', message: 'Bridge connected.' };
const DISCONNECTED_STATUS: BridgeStatus = { state: 'disconnected', message: 'Bridge disconnected.' };
/** The portfolio stamps the scenarios publish: the owner's and the one another account owns. */
const OWN_PORTFOLIO_MS = 1000;
const FOREIGN_ACCOUNT_LOGIN = '009999';
const FOREIGN_PORTFOLIO_MS = 2000;
const QUOTE_TIME_MS = 1000;
const QUOTE_SYMBOL = 'EURUSD';

function snapshotOf(symbol: string): MarketSnapshot {
  return { symbol, timeframe: 'M5', complete: true, candles: [] };
}

function quoteOf(bid: string, ask: string): QuoteSnapshot {
  return {
    symbol: QUOTE_SYMBOL,
    timeMs: QUOTE_TIME_MS,
    bid,
    ask,
    last: bid,
    volume: 10,
    volumeReal: '0',
    flags: 0,
  };
}

function portfolioOf(accountLogin: string, capturedAtMs: number): PortfolioSnapshot {
  return { accountLogin, capturedAtMs, positions: [], orders: [] };
}

/** The shared handlers over fresh shared stores, with the account refs the shared stream keeps. */
function createSharedBridgeRig() {
  const stores = createSharedBridgeStores();
  const run: SharedBridgeRun = { disposed: false, bridgeState: 'disconnected' };
  const accountRefs: AccountRefs = {
    accountLoginRef: { current: undefined },
    brokerServerRef: { current: undefined },
  };
  const bridgeEvents = createSharedBridgeHandlers({ run, stores, accountRefs });
  return { stores, accountRefs, bridgeEvents };
}

function readSharedSession(stores: SharedBridgeStores, { accountLoginRef, brokerServerRef }: AccountRefs) {
  return {
    portfolioMs: stores.portfolio.getState().portfolio?.capturedAtMs ?? null,
    accountLogin: accountLoginRef.current ?? null,
    brokerServer: brokerServerRef.current ?? null,
  };
}

/**
 * Applies each settle in order and reports what a waiter that arrived before any of them and one that
 * arrived after them all read, so the first answer is shown to be the only one.
 */
export async function readStartupAnswers(settles: boolean[]): Promise<boolean[]> {
  const startup = createBridgeStartup();
  const waitingBeforeAnySettle = startup.settled;
  for (const runtimeAvailable of settles) {
    startup.settle(runtimeAvailable);
  }
  return Promise.all([waitingBeforeAnySettle, startup.settled]);
}

/**
 * Two charts joined before startup settled available: each receives its own state while settle still runs,
 * so the count taken as settle returns shows both hand-overs happened before any render could follow.
 */
export async function readStartupHandOvers(): Promise<{ handedAtSettle: number; handed: string[] }> {
  const startup = createBridgeStartup();
  const handed: string[] = [];
  startup.join(Promise.resolve('EURUSD'), (symbol) => handed.push(`first:${symbol}`));
  startup.join(Promise.resolve('NAS100'), (symbol) => handed.push(`second:${symbol}`));
  await startup.joinedReads();
  startup.settle(true);
  return { handedAtSettle: handed.length, handed };
}

/** A chart joining once startup settled available receives its state as its own read answers. */
export async function readLateJoinHandOver(): Promise<string[]> {
  const startup = createBridgeStartup();
  startup.settle(true);
  const handed: string[] = [];
  startup.join(Promise.resolve('NAS100'), (symbol) => handed.push(symbol));
  await startup.joinedReads();
  return handed;
}

/** A read that failed counts as answered for `joinedReads`, so it holds nothing up, and hands no state over. */
export async function readFailedReadHandOver(): Promise<string[]> {
  const startup = createBridgeStartup();
  const handed: string[] = [];
  const failedRead: Promise<string> = Promise.reject(new Error('the chart state could not be read'));
  startup.join(failedRead, (symbol) => handed.push(symbol));
  startup.join(Promise.resolve('EURUSD'), (symbol) => handed.push(symbol));
  await startup.joinedReads();
  startup.settle(true);
  return handed;
}

/** A startup settled unavailable hands no chart its state, neither a read answered before it nor a later one. */
export async function readUnavailableHandOver(): Promise<string[]> {
  const startup = createBridgeStartup();
  const handed: string[] = [];
  startup.join(Promise.resolve('EURUSD'), (symbol) => handed.push(symbol));
  await startup.joinedReads();
  startup.settle(false);
  startup.join(Promise.resolve('NAS100'), (symbol) => handed.push(symbol));
  await startup.joinedReads();
  return handed;
}

/** A chart that left before startup settled is never handed its state. */
export async function readLeftChartHandOver(): Promise<string[]> {
  const startup = createBridgeStartup();
  const handed: string[] = [];
  const leave = startup.join(Promise.resolve('EURUSD'), (symbol) => handed.push(symbol));
  startup.join(Promise.resolve('NAS100'), (symbol) => handed.push(symbol));
  await startup.joinedReads();
  leave();
  startup.settle(true);
  return handed;
}

/** Two charts on one shared part: the shared account is theirs, market and quote stay each chart's own. */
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

/** A portfolio another account owns leaves the shared store empty; the owner's portfolio lands in it. */
export function readPortfolioOwnership() {
  const { stores, bridgeEvents } = createSharedBridgeRig();
  bridgeEvents.onAccountSnapshot({ payload: DEMO_ACCOUNT });
  bridgeEvents.onPortfolioSnapshot({ payload: portfolioOf(FOREIGN_ACCOUNT_LOGIN, FOREIGN_PORTFOLIO_MS) });
  const foreignPortfolioMs = stores.portfolio.getState().portfolio?.capturedAtMs ?? null;
  bridgeEvents.onPortfolioSnapshot({ payload: portfolioOf(DEMO_ACCOUNT.accountLogin, OWN_PORTFOLIO_MS) });
  return {
    foreignPortfolioMs,
    ownPortfolioMs: stores.portfolio.getState().portfolio?.capturedAtMs ?? null,
  };
}

/** A disconnect drops the portfolio and both account refs, so nothing of the old session reaches the next one. */
export function readDisconnectClearing() {
  const { stores, accountRefs, bridgeEvents } = createSharedBridgeRig();
  bridgeEvents.onBridgeStatus({ payload: CONNECTED_STATUS });
  bridgeEvents.onAccountSnapshot({ payload: DEMO_ACCOUNT });
  bridgeEvents.onPortfolioSnapshot({ payload: portfolioOf(DEMO_ACCOUNT.accountLogin, OWN_PORTFOLIO_MS) });
  const connected = readSharedSession(stores, accountRefs);
  bridgeEvents.onBridgeStatus({ payload: DISCONNECTED_STATUS });
  return { connected, disconnected: readSharedSession(stores, accountRefs) };
}

/** A republished account that says nothing new keeps the stored object, so nothing reading it renders again. */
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
