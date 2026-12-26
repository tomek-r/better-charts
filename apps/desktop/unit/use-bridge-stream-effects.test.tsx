// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { useBridgeStreamEffects } from '../src/features/bridge/useBridgeStreamEffects';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import type { PositionOverlayState } from '../src/features/chart/engine/trading/positionOverlayTypes';
import type {
  AccountSnapshot,
  BrokerSymbol,
  MarketSnapshot,
  OpenPosition,
  PortfolioSnapshot,
} from '../src/shared/bridge/types';
import type { AccountMoneyBasis } from '../src/shared/money';
import { accountOf, brokerSymbolOf, marketSnapshotOf, portfolioOf, positionOf } from './helpers/tradingData';

afterEach(cleanup);

/** The stream fields the hook syncs the overlay from. */
type StreamSession = Parameters<typeof useBridgeStreamEffects>[0];

/** The chart side the hook reads and drives: the controller, the overlay, the swap flag and the callbacks. */
type StreamOptions = Parameters<typeof useBridgeStreamEffects>[1];

/** The digits a fresh overlay holds: no sync computes it, so a sync that ran shows in the digits. */
const STALE_DIGITS = 1;

/** The precision the quote asks for; it differs from the instrument's digits, so the chosen source shows. */
const QUOTE_PRECISION = 3;

/** The instrument of the symbol on screen. */
const EURUSD: BrokerSymbol = brokerSymbolOf({
  tickValueProfit: '1.00',
  tickValueLoss: '1.00',
  volumeMax: '100.00',
});

/** The same instrument under another symbol, as a pick the bridge has not answered leaves it. */
const GBPUSD: BrokerSymbol = { ...EURUSD, symbol: 'GBPUSD', description: 'British Pound vs US Dollar' };

/** The account the bridge published, priced in dollars with two decimals. */
const USD_ACCOUNT: AccountSnapshot = accountOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  margin: '500.00',
  freeMargin: '9500.00',
  marginLevel: '2000.00',
  marginMode: 0,
});

/** The same account whose currency the bridge padded with spaces. */
const PADDED_USD_ACCOUNT: AccountSnapshot = { ...USD_ACCOUNT, currency: '  USD  ' };

/** The same account whose currency the bridge sent blank. */
const BLANK_CURRENCY_ACCOUNT: AccountSnapshot = { ...USD_ACCOUNT, currency: '   ' };

/** What the overlay derives from the dollars of the account and the tick values of EURUSD. */
const USD_MONEY_BASIS: AccountMoneyBasis = {
  currency: 'USD',
  currencyDigits: 2,
  tickSize: 0.00001,
  tickValueProfit: 1,
  tickValueLoss: 1,
};

/** One open position, in profit so the overlay writes the account currency on its line. */
const EURUSD_POSITION: OpenPosition = positionOf({
  ticket: '1001',
  volume: '1.00',
  profit: '100.00',
  volumeMin: undefined,
  volumeStep: undefined,
});

/** The portfolio of the account, holding that one position. */
const EURUSD_PORTFOLIO: PortfolioSnapshot = portfolioOf({
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  positions: [EURUSD_POSITION],
});

/** The market snapshot of one symbol with no candles drawn yet. */
function snapshotOf(symbol: string): MarketSnapshot {
  return marketSnapshotOf({ symbol, timeframe: undefined });
}

/** The stream of the symbol on screen, with the instrument, account and portfolio the bridge sent. */
const EURUSD_STREAM: StreamSession = {
  snapshot: snapshotOf('EURUSD'),
  instrument: EURUSD,
  account: USD_ACCOUNT,
  portfolio: EURUSD_PORTFOLIO,
  quotePrecision: QUOTE_PRECISION,
};

/** One account-currency case: the account the bridge sent and what the overlay shows of it. */
interface CurrencyCase {
  name: string;
  account: AccountSnapshot | undefined;
  money: AccountMoneyBasis | undefined;
  pnl: string | undefined;
}

/** The space padding is trimmed off the currency, while a blank currency and no account carry no money. */
const CURRENCY_CASES: readonly CurrencyCase[] = [
  {
    name: 'a padded account currency',
    account: PADDED_USD_ACCOUNT,
    money: USD_MONEY_BASIS,
    pnl: '+100.00 USD',
  },
  { name: 'a blank account currency', account: BLANK_CURRENCY_ACCOUNT, money: undefined, pnl: undefined },
  { name: 'no account yet', account: undefined, money: undefined, pnl: undefined },
];

/** How one case's chart stands before the effect runs. */
interface EffectsSetup {
  /** Whether the chart has a controller; false leaves the hook nothing to sync into. */
  chartOpen?: boolean;
  /** Whether this chart is the draft's chart, so its pending swap is the one to honour. */
  activeChart?: boolean;
  /** The draft's swap flag the chart holds. */
  swapPending?: boolean;
  /** Whether clearStagedWidget repaints the widget itself and answers so. */
  widgetRepaints?: boolean;
}

/** The chart a case mounts the hook on, and the record of what the effects did. */
interface EffectsRig {
  /** The overlay the hook syncs. */
  readonly overlay: { current: PositionOverlayState };
  /** The draft's swap flag the hook reads and may clear. */
  readonly swap: { current: boolean };
  /** 'clear' for clearStagedWidget and 'refresh' for refreshOverlays, in the order they ran. */
  readonly calls: string[];
  /** The swap flag clearStagedWidget read while it ran. */
  readonly flagAtClear: boolean[];
  /** Renders again with `session` after a bridge sync tick. */
  rerenderOnTick(session: StreamSession): void;
  /** Renders again with another session, without a sync tick. */
  rerenderWith(session: StreamSession): void;
  unmount(): void;
}

/** A chart controller whose one recorded work is the overlay repaint the effect asks for. */
function chartControllerOf(calls: string[]): ChartController {
  return {
    refreshOverlays: () => {
      calls.push('refresh');
    },
  } as unknown as ChartController;
}

/** Mounts the hook on a chart of its own, keeping every chart-side piece the same identity across renders. */
function renderEffects(session: StreamSession, setup: EffectsSetup = {}): EffectsRig {
  const calls: string[] = [];
  const flagAtClear: boolean[] = [];
  const swap: { current: boolean } = { current: setup.swapPending ?? false };
  const overlay: { current: PositionOverlayState } = {
    current: { positions: [], orders: [], digits: STALE_DIGITS, drag: null, hit: {} },
  };
  const chart: { current: ChartController | null } = {
    current: setup.chartOpen === false ? null : chartControllerOf(calls),
  };
  const switches = { activeChart: setup.activeChart ?? true, widgetRepaints: setup.widgetRepaints ?? true };
  const clearStagedWidget = (): boolean => {
    flagAtClear.push(swap.current);
    calls.push('clear');
    return switches.widgetRepaints;
  };
  const isActiveChart = (): boolean => switches.activeChart;
  const optionsFor = (tradingSyncTick: number): StreamOptions => ({
    chart,
    positionOverlayState: overlay,
    tradingSyncTick,
    partialCloseAvailable: false,
    submitSwapPendingRef: swap,
    clearStagedWidget,
    isActiveChart,
  });
  let syncTick = 0;
  const hook = renderHook(
    ({ stream, tick }: { stream: StreamSession; tick: number }) => useBridgeStreamEffects(stream, optionsFor(tick)),
    { initialProps: { stream: session, tick: syncTick } },
  );
  return {
    overlay,
    swap,
    calls,
    flagAtClear,
    rerenderOnTick(next) {
      syncTick += 1;
      hook.rerender({ stream: next, tick: syncTick });
    },
    rerenderWith(next) {
      hook.rerender({ stream: next, tick: syncTick });
    },
    unmount: () => hook.unmount(),
  };
}

test('the overlay shows the symbol on screen with the instrument digits and the account money basis', () => {
  const rig = renderEffects(EURUSD_STREAM);

  expect(rig.overlay.current).toStrictEqual({
    positions: [
      {
        id: '1001',
        side: 'buy',
        volume: '1',
        entry: 1.085,
        currentPrice: 1.086,
        stopLoss: undefined,
        takeProfit: undefined,
        pnl: '+100.00 USD',
        slMoney: undefined,
        tpMoney: undefined,
      },
    ],
    orders: [],
    digits: 5,
    pointSize: 0.00001,
    money: USD_MONEY_BASIS,
    drag: null,
    hit: {},
  });
  expect(rig.calls).toEqual(['refresh']);
});

/** The overlay of a stream whose instrument is not the symbol on screen: quote precision, no point size, no money basis. */
function expectQuotePrecisionOverlay(rig: EffectsRig): void {
  expect(rig.overlay.current.digits).toBe(QUOTE_PRECISION);
  expect(rig.overlay.current.pointSize).toBeUndefined();
  expect(rig.overlay.current.money).toBeUndefined();
  expect(rig.overlay.current.positions.map((position) => position.pnl)).toEqual(['+100.00 USD']);
  expect(rig.calls).toEqual(['refresh']);
}

test('an instrument of another symbol leaves the overlay on the quote precision without a money basis', () => {
  const rig = renderEffects({ ...EURUSD_STREAM, instrument: GBPUSD });

  expectQuotePrecisionOverlay(rig);
});

test('with no instrument the overlay syncs on the quote precision', () => {
  const rig = renderEffects({ ...EURUSD_STREAM, instrument: undefined });

  expectQuotePrecisionOverlay(rig);
});

test('with neither instrument nor quote precision the overlay keeps its own digits', () => {
  const rig = renderEffects({ ...EURUSD_STREAM, instrument: undefined, quotePrecision: undefined });

  expect(rig.overlay.current.digits).toBe(STALE_DIGITS);
  expect(rig.overlay.current.money).toBeUndefined();
  expect(rig.overlay.current.positions.map((position) => position.entry)).toEqual([1.085]);
  expect(rig.calls).toEqual(['refresh']);
});

for (const currencyCase of CURRENCY_CASES) {
  test(`${currencyCase.name} decides the money basis and the pnl text of the overlay`, () => {
    const rig = renderEffects({ ...EURUSD_STREAM, account: currencyCase.account });

    expect(rig.overlay.current.digits).toBe(5);
    expect(rig.overlay.current.money).toStrictEqual(currencyCase.money);
    expect(rig.overlay.current.positions.map((position) => position.pnl)).toEqual([currencyCase.pnl]);
    expect(rig.calls).toEqual(['refresh']);
  });
}

test('the chart the draft belongs to clears its swap flag and swaps the staged rows without a repaint', () => {
  const rig = renderEffects(EURUSD_STREAM, { swapPending: true });

  expect(rig.swap.current).toBe(false);
  expect(rig.flagAtClear).toEqual([false]);
  expect(rig.calls).toEqual(['clear']);
});

test('a pending swap whose widget repainted nothing repaints the overlays after it', () => {
  const rig = renderEffects(EURUSD_STREAM, { swapPending: true, widgetRepaints: false });

  expect(rig.swap.current).toBe(false);
  expect(rig.flagAtClear).toEqual([false]);
  expect(rig.calls).toEqual(['clear', 'refresh']);
});

test('a chart the draft does not belong to leaves the pending swap and repaints', () => {
  const rig = renderEffects(EURUSD_STREAM, { swapPending: true, activeChart: false });

  expect(rig.swap.current).toBe(true);
  expect(rig.flagAtClear).toEqual([]);
  expect(rig.calls).toEqual(['refresh']);
});

test('an active chart with no pending swap repaints without clearing the staged widget', () => {
  const rig = renderEffects(EURUSD_STREAM, { swapPending: false, widgetRepaints: true });

  expect(rig.swap.current).toBe(false);
  expect(rig.flagAtClear).toEqual([]);
  expect(rig.calls).toEqual(['refresh']);
});

test('a sync that changed nothing repaints nothing', () => {
  const rig = renderEffects(EURUSD_STREAM);
  rig.rerenderOnTick(EURUSD_STREAM);

  expect(rig.flagAtClear).toEqual([]);
  expect(rig.calls).toEqual(['refresh']);
});

test('a pending swap is picked up on the next sync tick', () => {
  const rig = renderEffects(EURUSD_STREAM);
  rig.swap.current = true;
  rig.rerenderOnTick(EURUSD_STREAM);

  expect(rig.flagAtClear).toEqual([false]);
  expect(rig.swap.current).toBe(false);
  expect(rig.calls).toEqual(['refresh', 'clear']);
});

test('the overlay follows the symbol the snapshot names', () => {
  const rig = renderEffects(EURUSD_STREAM);
  rig.rerenderWith({ ...EURUSD_STREAM, snapshot: snapshotOf('GBPUSD') });

  expect(rig.overlay.current.digits).toBe(QUOTE_PRECISION);
  expect(rig.overlay.current.positions).toEqual([]);
  expect(rig.calls).toEqual(['refresh', 'refresh']);
});

test('unmounting the hook leaves the pending swap and the chart untouched', () => {
  const rig = renderEffects(EURUSD_STREAM);
  rig.swap.current = true;
  rig.unmount();

  expect(rig.swap.current).toBe(true);
  expect(rig.calls).toEqual(['refresh']);
});

test('a chart with no controller yet syncs nothing and keeps the pending swap', () => {
  const rig = renderEffects(EURUSD_STREAM, { chartOpen: false, swapPending: true });

  expect(rig.overlay.current.digits).toBe(STALE_DIGITS);
  expect(rig.overlay.current.positions).toEqual([]);
  expect(rig.overlay.current.money).toBeUndefined();
  expect(rig.swap.current).toBe(true);
  expect(rig.calls).toEqual([]);
});
