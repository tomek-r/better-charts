import type { PositionDrag } from '../../src/features/chart/engine/trading/positionOverlayTypes';
import type { OrderTicketDraftStore } from '../../src/features/order-ticket/draft/orderTicketStores';
import type {
  AccountSnapshot,
  BridgeStatus,
  BrokerSymbol,
  Candle,
  MarketSnapshot,
  OpenPosition,
  OrderCheckResult,
  PendingModification,
  PortfolioSnapshot,
  QuoteSnapshot,
  RiskPreview,
} from '../../src/shared/bridge/types';

const ACCOUNT_LOGIN = '123456';
const BROKER_SERVER = 'Demo-Server';
const EURUSD = 'EURUSD';
const SHARED_TIME_MS = 1_700_000_000_000;

export function brokerSymbolOf(changes: Partial<BrokerSymbol> = {}): BrokerSymbol {
  return {
    symbol: EURUSD,
    volumeMin: '0.01',
    volumeMax: '10.00',
    volumeStep: '0.01',
    digits: 5,
    tickSize: '0.00001',
    pointSize: '0.00001',
    contractSize: '100000',
    tickValueProfit: '1',
    tickValueLoss: '1',
    tickValueCurrency: 'USD',
    description: 'Euro vs US Dollar',
    stopsLevel: 0,
    tradeMode: 4,
    freezeLevel: 0,
    fillingMode: 1,
    expirationMode: 0,
    orderMode: 15,
    tradeExecution: 2,
    ...changes,
  };
}

export function testSymbolOf(changes: Partial<BrokerSymbol> = {}): BrokerSymbol {
  return {
    symbol: 'TEST',
    volumeMin: '0.01',
    volumeMax: '100',
    volumeStep: '0.01',
    digits: 2,
    tickSize: '0.01',
    pointSize: '0.01',
    contractSize: '1',
    tickValueProfit: undefined,
    tickValueLoss: undefined,
    tickValueCurrency: undefined,
    description: 'Test instrument',
    stopsLevel: 0,
    tradeMode: 0,
    freezeLevel: 0,
    fillingMode: 0,
    expirationMode: 0,
    orderMode: 0,
    tradeExecution: 0,
    ...changes,
  };
}

export function accountOf(changes: Partial<AccountSnapshot> = {}): AccountSnapshot {
  return {
    accountLogin: ACCOUNT_LOGIN,
    balance: '10000.00',
    brokerServer: BROKER_SERVER,
    currency: 'USD',
    currencyDigits: 2,
    equity: '10000.00',
    expertAllowed: true,
    freeMargin: '10000.00',
    leverage: 100,
    margin: '0.00',
    marginLevel: '0.00',
    marginMode: 2,
    tradeAllowed: true,
    ...changes,
  };
}

export function quoteOf(symbol: string, bid: string, ask: string, changes: Partial<QuoteSnapshot> = {}): QuoteSnapshot {
  return {
    ask,
    bid,
    flags: 0,
    last: bid,
    symbol,
    timeMs: SHARED_TIME_MS,
    volume: 0,
    volumeReal: '0',
    ...changes,
  };
}

export function candleOf(changes: Partial<Candle> = {}): Candle {
  return {
    timeMs: SHARED_TIME_MS,
    open: '1.08500',
    high: '1.08600',
    low: '1.08400',
    close: '1.08550',
    tickVolume: 100,
    spread: 10,
    realVolume: 50,
    ...changes,
  };
}

export function marketSnapshotOf(changes: Partial<MarketSnapshot> = {}): MarketSnapshot {
  return {
    complete: true,
    symbol: EURUSD,
    timeframe: 'M5',
    candles: [],
    ...changes,
  };
}

export function orderCheckOf(changes: Partial<OrderCheckResult> = {}): OrderCheckResult {
  return {
    accountLogin: ACCOUNT_LOGIN,
    balance: '10000.00',
    brokerServer: BROKER_SERVER,
    checkPassed: true,
    checkPrice: '1.08500',
    checkedAtMs: SHARED_TIME_MS,
    comment: '',
    draftId: 'draft-2',
    draftVersion: 2,
    equity: '10000.00',
    freeMargin: '9500.00',
    lastError: 0,
    margin: '500.00',
    marginLevel: '2000.00',
    orderKind: 'limit',
    profit: '0.00',
    requestedEntry: '1.08500',
    retcode: 0,
    side: 'buy',
    stopLoss: '1.08000',
    symbol: EURUSD,
    takeProfit: '1.09000',
    volume: '0.50',
    ...changes,
  };
}

export function riskPreviewOf(changes: Partial<RiskPreview> = {}): RiskPreview {
  return {
    currency: 'USD',
    draftVersion: 2,
    entry: '1.08500',
    estimatedMargin: '0.00',
    estimatedReward: '200.00',
    estimatedRisk: '100.00',
    quotedAtMs: SHARED_TIME_MS,
    riskBudget: '100.00',
    rr: '2.00',
    side: 'buy',
    stopLoss: '1.08000',
    symbol: EURUSD,
    takeProfit: '1.09000',
    volume: '0.50',
    ...changes,
  };
}

export function positionOf(changes: Partial<OpenPosition> = {}): OpenPosition {
  return {
    positionId: '1001',
    ticket: '555001',
    symbol: EURUSD,
    side: 'buy',
    volume: '1',
    priceOpen: '1.08500',
    priceCurrent: '1.08600',
    profit: '12.00',
    swap: '0.00',
    magic: '0',
    timeMs: SHARED_TIME_MS,
    volumeMin: '0.01',
    volumeStep: '0.01',
    ...changes,
  };
}

export function portfolioOf(changes: Partial<PortfolioSnapshot> = {}): PortfolioSnapshot {
  return {
    capturedAtMs: SHARED_TIME_MS,
    accountLogin: ACCOUNT_LOGIN,
    brokerServer: BROKER_SERVER,
    positions: [],
    orders: [],
    ...changes,
  };
}

export function connectedStatusOf(changes: Partial<BridgeStatus> = {}): BridgeStatus {
  return {
    state: 'connected',
    marketSession: {
      symbol: 'TEST',
      isOpen: true,
      tradeMode: 1,
      serverTimeMs: SHARED_TIME_MS,
    },
    ...changes,
  };
}

export function filledDraftOf(changes: Partial<OrderTicketDraftStore> = {}): OrderTicketDraftStore {
  return {
    dragSlMoney: '-$10.00',
    draftVersion: 2,
    entry: '1.08500',
    equityAllocationPercent: '25',
    limitPrice: '1.08000',
    orderKind: 'limit',
    orderVolume: '0.50',
    priceMode: 'offset',
    priceOffset: '25',
    priceReference: 'bid',
    riskAmount: '100.00',
    riskSide: 'buy',
    slOn: true,
    slUnit: 'price',
    stagedDragging: true,
    stagedOnChart: true,
    stopLoss: '1.08000',
    stopLossEditing: true,
    takeProfit: '1.09000',
    ticketStage: 'review',
    timeInForce: 'day',
    tpOn: true,
    tpUnit: 'price',
    unitsMode: 'money',
    volumeManual: true,
    ...changes,
  };
}

/** The stop-loss drag the chart overlay holds in flight while a command acts on it. */
export function liveStopLossDrag(): PositionDrag {
  return { kind: 'sl', id: '1001', price: 1.084, money: '-$10.00' };
}

/** The draft the chart staged for the stop-loss drag of one position, awaiting the command that sends it. */
export function positionStopLossDraft(): PendingModification {
  return {
    kind: 'positionModify',
    summary: 'position 1001 stop loss → 1.0840',
    targetId: '1001',
    stopLoss: '1.0840',
  };
}
