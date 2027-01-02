import { expect, test } from '@playwright/test';
import {
  normalizeAccount,
  normalizeBarUpdate,
  normalizeCandle,
  normalizeHistoryPage,
  normalizePortfolio,
  normalizeQuote,
  normalizeSnapshot,
  validCandlesOf,
} from '../src/features/bridge/bridgePayloadNormalizers';
import type { RawCandle } from '../src/features/bridge/bridgePayloadNormalizers';
import type { Candle, MarketSnapshot, OpenPosition, PendingOrder, PortfolioSnapshot } from '../src/shared/bridge/types';

const validCandle: Candle = {
  timeMs: 1_500,
  open: '1.23000',
  high: '1.24000',
  low: '1.22000',
  close: '1.23500',
  tickVolume: 12,
  spread: 2,
  realVolume: 0,
};

type WirePosition = Partial<OpenPosition & { volume_min: string | null; volume_step: string | null }>;
type WireSnapshot = Partial<Omit<MarketSnapshot, 'candles'> & { candles: RawCandle[] }>;
type WirePortfolio = Partial<
  Omit<PortfolioSnapshot, 'positions' | 'orders'> & { positions: WirePosition[]; orders: Partial<PendingOrder>[] }
>;

/**
 * Bridge events arrive as parsed JSON, so a payload can omit fields the declared parameter types require.
 * These wrappers hand the normalizers the wire shapes those declared types hide.
 */
function normalizeWireSnapshot(raw: WireSnapshot): MarketSnapshot {
  return normalizeSnapshot(raw as MarketSnapshot & { candles?: RawCandle[] });
}

function normalizeWirePortfolio(raw: WirePortfolio): PortfolioSnapshot {
  return normalizePortfolio(raw as PortfolioSnapshot);
}

test('normalizing an empty candle falls back to blank prices and zeroed numbers', () => {
  expect(normalizeCandle({})).toEqual({
    timeMs: 0,
    open: '',
    high: '',
    low: '',
    close: '',
    tickVolume: 0,
    spread: 0,
    realVolume: 0,
  });
});

test('normalizing a candle reads the snake_case wire fields', () => {
  expect(
    normalizeCandle({
      time_ms: 1_500,
      open: '1.10000',
      high: '1.20000',
      low: '1.00000',
      close: '1.15000',
      tick_volume: 12,
      spread: 2,
      real_volume: 3,
    }),
  ).toEqual({
    timeMs: 1_500,
    open: '1.10000',
    high: '1.20000',
    low: '1.00000',
    close: '1.15000',
    tickVolume: 12,
    spread: 2,
    realVolume: 3,
  });
});

test('normalizing a candle keeps the camelCase fields over their snake_case twins', () => {
  expect(
    normalizeCandle({
      timeMs: 2_000,
      time_ms: 1_000,
      tickVolume: 7,
      tick_volume: 8,
      realVolume: 9,
      real_volume: 10,
    }),
  ).toEqual({
    timeMs: 2_000,
    open: '',
    high: '',
    low: '',
    close: '',
    tickVolume: 7,
    spread: 0,
    realVolume: 9,
  });
});

test('normalizing a market snapshot maps its raw candles', () => {
  const snapshot = normalizeWireSnapshot({
    symbol: 'EURUSD',
    timeframe: 'M1',
    complete: true,
    candles: [
      {
        time_ms: 1_500,
        open: '1.10000',
        high: '1.20000',
        low: '1.00000',
        close: '1.15000',
        tick_volume: 4,
      },
    ],
  });
  expect(snapshot).toEqual({
    symbol: 'EURUSD',
    timeframe: 'M1',
    complete: true,
    candles: [
      {
        timeMs: 1_500,
        open: '1.10000',
        high: '1.20000',
        low: '1.00000',
        close: '1.15000',
        tickVolume: 4,
        spread: 0,
        realVolume: 0,
      },
    ],
  });
});

test('normalizing a market snapshot without candles reports an empty candle list', () => {
  expect(normalizeWireSnapshot({ symbol: 'EURUSD', timeframe: 'M5', complete: false })).toEqual({
    symbol: 'EURUSD',
    timeframe: 'M5',
    complete: false,
    candles: [],
  });
});

test('normalizing a history page reads its snake_case wire fields', () => {
  expect(
    normalizeHistoryPage({
      symbol: 'EURUSD',
      timeframe: 'H1',
      complete: true,
      before_ms: 600_000,
      candles: [validCandle],
    }),
  ).toEqual({
    symbol: 'EURUSD',
    timeframe: 'H1',
    complete: true,
    beforeMs: 600_000,
    candles: [validCandle],
  });
});

test('normalizing an empty history page falls back to blank defaults', () => {
  expect(normalizeHistoryPage({})).toEqual({
    symbol: '',
    timeframe: '',
    complete: false,
    beforeMs: 0,
    candles: [],
  });
});

test('normalizing a history page keeps the camelCase anchor over its snake_case twin', () => {
  expect(normalizeHistoryPage({ beforeMs: 900_000, before_ms: 600_000 })).toEqual({
    symbol: '',
    timeframe: '',
    complete: false,
    beforeMs: 900_000,
    candles: [],
  });
});

test('valid candle filtering drops every candle the renderer refuses', () => {
  const belowHigh = { ...validCandle, high: '1.22900' };
  const zeroTime = { ...validCandle, timeMs: 0 };
  expect(validCandlesOf([belowHigh, validCandle, zeroTime])).toEqual([validCandle]);
});

test('normalizing a named bar update keeps its own series', () => {
  const update = normalizeBarUpdate(
    {
      symbol: 'GBPUSD',
      timeframe: 'M5',
      candle: {
        timeMs: 600_000,
        open: '1.30000',
        high: '1.31000',
        low: '1.29000',
        close: '1.30500',
        tickVolume: 5,
        spread: 1,
        realVolume: 0,
      },
    },
    { symbol: 'EURUSD', timeframe: 'M1' },
  );
  expect(update).toEqual({
    candle: {
      timeMs: 600_000,
      open: '1.30000',
      high: '1.31000',
      low: '1.29000',
      close: '1.30500',
      tickVolume: 5,
      spread: 1,
      realVolume: 0,
    },
    symbol: 'GBPUSD',
    timeframe: 'M5',
  });
});

test('normalizing a bare candle update borrows the current series', () => {
  const update = normalizeBarUpdate(
    {
      timeMs: 60_000,
      open: '1.10000',
      high: '1.11000',
      low: '1.09000',
      close: '1.10500',
      tickVolume: 3,
      spread: 0,
      realVolume: 0,
    },
    { symbol: 'EURUSD', timeframe: 'M1' },
  );
  expect(update).toEqual({
    candle: {
      timeMs: 60_000,
      open: '1.10000',
      high: '1.11000',
      low: '1.09000',
      close: '1.10500',
      tickVolume: 3,
      spread: 0,
      realVolume: 0,
    },
    symbol: 'EURUSD',
    timeframe: 'M1',
  });
});

test('normalizing a quote reads the snake_case wire fields', () => {
  expect(
    normalizeQuote({
      symbol: 'EURUSD',
      time_ms: 1_200,
      bid: '1.10000',
      ask: '1.10020',
      last: '1.10010',
      volume: 40,
      volume_real: 0.75,
      flags: 6,
    }),
  ).toEqual({
    symbol: 'EURUSD',
    timeMs: 1_200,
    bid: '1.10000',
    ask: '1.10020',
    last: '1.10010',
    volume: 40,
    volumeReal: '0.75',
    flags: 6,
  });
});

test('normalizing an empty quote falls back to blank defaults', () => {
  expect(normalizeQuote({})).toEqual({
    symbol: '',
    timeMs: 0,
    bid: '',
    ask: '',
    last: '',
    volume: 0,
    volumeReal: '',
    flags: 0,
  });
});

test('normalizing a quote keeps the camelCase fields over their snake_case twins', () => {
  expect(normalizeQuote({ timeMs: 2_000, time_ms: 1_000, volumeReal: '1.50', volume_real: '9.90' })).toEqual({
    symbol: '',
    timeMs: 2_000,
    bid: '',
    ask: '',
    last: '',
    volume: 0,
    volumeReal: '1.50',
    flags: 0,
  });
});

/** Mode, threshold and owner fields that both wire-format tests expect to read unchanged. */
const SHARED_ACCOUNT_FIELDS = {
  accountTradeMode: 2,
  accountTradeModeName: 'real',
  marginCallLevel: '50.00',
  stopOutLevel: '20.00',
  marginLevelsMode: 1,
  marginLevelsUnit: 'percent',
  accountCompany: 'Broker Ltd',
  accountName: 'Jane Trader',
};

test('normalizing an account reads the snake_case wire fields', () => {
  const account = normalizeAccount({
    account_login: '5001234',
    broker_server: 'Broker-Demo',
    currency: 'USD',
    currency_digits: 3,
    balance: '10000.00',
    equity: '10100.00',
    margin: '200.00',
    free_margin: '9900.00',
    margin_level: '5050.00',
    leverage: 100,
    margin_mode: 2,
    trade_allowed: true,
    expert_allowed: true,
    account_trade_mode: 2,
    account_trade_mode_name: 'real',
    margin_call_level: '50.00',
    stop_out_level: '20.00',
    margin_levels_mode: 1,
    margin_levels_unit: 'percent',
    account_company: 'Broker Ltd',
    account_name: 'Jane Trader',
  });
  expect(account).toEqual({
    accountLogin: '5001234',
    brokerServer: 'Broker-Demo',
    currency: 'USD',
    currencyDigits: 3,
    balance: '10000.00',
    equity: '10100.00',
    margin: '200.00',
    freeMargin: '9900.00',
    marginLevel: '5050.00',
    leverage: 100,
    marginMode: 2,
    tradeAllowed: true,
    expertAllowed: true,
    ...SHARED_ACCOUNT_FIELDS,
  });
});

test('normalizing an empty account falls back to blank defaults and unknown thresholds', () => {
  expect(normalizeAccount({})).toEqual({
    accountLogin: '',
    brokerServer: '',
    currency: '',
    currencyDigits: 2,
    balance: '',
    equity: '',
    margin: '',
    freeMargin: '',
    marginLevel: '',
    leverage: 0,
    marginMode: -1,
    tradeAllowed: false,
    expertAllowed: false,
    accountTradeMode: undefined,
    accountTradeModeName: undefined,
    marginCallLevel: null,
    stopOutLevel: null,
    marginLevelsMode: null,
    marginLevelsUnit: 'unknown',
    accountCompany: null,
    accountName: null,
  });
});

test('normalizing an account keeps the camelCase fields over their snake_case twins', () => {
  const account = normalizeAccount({
    accountLogin: '7001234',
    account_login: '5001234',
    brokerServer: 'Broker-Live',
    broker_server: 'Broker-Demo',
    currencyDigits: 4,
    currency_digits: 2,
    freeMargin: '500.00',
    free_margin: '400.00',
    marginLevel: '1000.00',
    margin_level: '2000.00',
    marginMode: 2,
    margin_mode: 0,
    accountTradeMode: 2,
    account_trade_mode: 0,
    accountTradeModeName: 'real',
    account_trade_mode_name: 'demo',
    marginCallLevel: '50.00',
    margin_call_level: '30.00',
    stopOutLevel: '20.00',
    stop_out_level: '10.00',
    marginLevelsMode: 1,
    margin_levels_mode: 0,
    marginLevelsUnit: 'percent',
    margin_levels_unit: 'money',
    accountCompany: 'Broker Ltd',
    account_company: 'Other Ltd',
    accountName: 'Jane Trader',
    account_name: 'Other Trader',
  });
  expect(account).toEqual({
    accountLogin: '7001234',
    brokerServer: 'Broker-Live',
    currency: '',
    currencyDigits: 4,
    balance: '',
    equity: '',
    margin: '',
    freeMargin: '500.00',
    marginLevel: '1000.00',
    leverage: 0,
    marginMode: 2,
    tradeAllowed: false,
    expertAllowed: false,
    ...SHARED_ACCOUNT_FIELDS,
  });
});

test('normalizing a portfolio maps its position and order', () => {
  const portfolio = normalizeWirePortfolio({
    accountLogin: '5001234',
    brokerServer: 'Broker-Demo',
    capturedAtMs: 1_700_000_000_000,
    positions: [
      {
        ticket: '7001',
        positionId: '7002',
        symbol: 'EURUSD',
        timeMs: 1_700_000_000_000,
        magic: '42',
        side: 'buy',
        volume: '0.10',
        priceOpen: '1.10000',
        priceCurrent: '1.10500',
        profit: '12.50',
        swap: '-1.20',
        stopLoss: '1.09000',
        takeProfit: '1.12000',
        volumeMin: '0.01',
        volumeStep: '0.05',
      },
    ],
    orders: [
      {
        orderId: '8001',
        symbol: 'EURUSD',
        timeSetupMs: 1_700_000_100_000,
        expirationMs: 1_700_003_600_000,
        magic: '42',
        orderType: 'limit',
        state: 'placed',
        volumeInitial: '0.20',
        volumeCurrent: '0.10',
        priceOpen: '1.20000',
        priceCurrent: '1.20000',
        stopLoss: '1.19000',
        takeProfit: '1.22000',
      },
    ],
  });
  // The expected portfolio is written out separately from the input so a normalizer that echoes its input fails.
  // jscpd:ignore-start
  expect(portfolio).toEqual({
    accountLogin: '5001234',
    brokerServer: 'Broker-Demo',
    capturedAtMs: 1_700_000_000_000,
    positions: [
      {
        ticket: '7001',
        positionId: '7002',
        symbol: 'EURUSD',
        timeMs: 1_700_000_000_000,
        magic: '42',
        side: 'buy',
        volume: '0.10',
        priceOpen: '1.10000',
        priceCurrent: '1.10500',
        profit: '12.50',
        swap: '-1.20',
        stopLoss: '1.09000',
        takeProfit: '1.12000',
        volumeMin: '0.01',
        volumeStep: '0.05',
      },
    ],
    orders: [
      {
        orderId: '8001',
        symbol: 'EURUSD',
        timeSetupMs: 1_700_000_100_000,
        expirationMs: 1_700_003_600_000,
        magic: '42',
        orderType: 'limit',
        state: 'placed',
        volumeInitial: '0.20',
        volumeCurrent: '0.10',
        priceOpen: '1.20000',
        priceCurrent: '1.20000',
        stopLoss: '1.19000',
        takeProfit: '1.22000',
      },
    ],
  });
  // jscpd:ignore-end
});

test('normalizing an empty portfolio reports no positions, orders or broker server', () => {
  expect(normalizeWirePortfolio({})).toEqual({
    accountLogin: '',
    capturedAtMs: 0,
    positions: [],
    orders: [],
  });
});

test('normalizing a position without values blanks every text field', () => {
  expect(normalizeWirePortfolio({ positions: [{}] }).positions).toEqual([
    {
      ticket: '',
      positionId: '',
      symbol: '',
      timeMs: 0,
      magic: '',
      side: '',
      volume: '',
      priceOpen: '',
      priceCurrent: '',
      profit: '',
      swap: '',
    },
  ]);
});

test('normalizing an order without values blanks every text field', () => {
  expect(normalizeWirePortfolio({ orders: [{}] }).orders).toEqual([
    {
      orderId: '',
      symbol: '',
      timeSetupMs: 0,
      magic: '',
      orderType: '',
      state: '',
      volumeInitial: '',
      volumeCurrent: '',
      priceOpen: '',
      priceCurrent: '',
    },
  ]);
});

test('normalizing a position falls back to the snake_case lot limits', () => {
  const lotLimitsOf = (position: WirePosition) =>
    normalizeWirePortfolio({ positions: [position] }).positions.map((normalized) => ({
      volumeMin: normalized.volumeMin,
      volumeStep: normalized.volumeStep,
    }));
  expect(lotLimitsOf({ volume_min: '0.01', volume_step: '0.05' })).toEqual([{ volumeMin: '0.01', volumeStep: '0.05' }]);
  expect(lotLimitsOf({ volumeMin: '1.00', volume_min: '0.01', volumeStep: '0.50', volume_step: '0.05' })).toEqual([
    { volumeMin: '1.00', volumeStep: '0.50' },
  ]);
});
