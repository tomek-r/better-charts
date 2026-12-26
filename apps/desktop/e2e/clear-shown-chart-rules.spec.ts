import { expect, test } from '@playwright/test';
import type { SetStateAction } from 'react';

import { clearShownChart } from '../src/features/bridge/market/clearShownChart';
import { HistoryViewportMode } from '../src/features/chart/engine/bars/historyViewportMode';
import type { ReplaceHistoryOptions } from '../src/features/chart/engine/surface/chartHistory';
import type { BrokerSymbol, Candle, MarketSnapshot, QuoteSnapshot } from '../src/shared/bridge/types';

/** What the chart showed before it was put away. */
const SHOWN_SYMBOL = 'EURUSD';
const SHOWN_TIMEFRAME = 'M1';
const SHOWN_KEY = `${SHOWN_SYMBOL}|${SHOWN_TIMEFRAME}`;
const SHOWN_CANDLE: Candle = {
  timeMs: 1_700_000_000_000,
  open: '1.10000',
  high: '1.10100',
  low: '1.09900',
  close: '1.10050',
  tickVolume: 42,
  spread: 12,
  realVolume: 3,
};

type ChartArgument = Parameters<typeof clearShownChart>[0];
type ClearedChartSession = Parameters<typeof clearShownChart>[1];
type ShownChartController = NonNullable<ChartArgument['current']>;

type HistoryReplacement = {
  candles: readonly Candle[];
  options: ReplaceHistoryOptions | undefined;
};

type ChartCalls = {
  symbols: string[];
  replacements: HistoryReplacement[];
};

type SessionCalls = {
  latestCandles: (Candle | undefined)[];
  snapshots: MarketSnapshot[];
  instruments: (BrokerSymbol | undefined)[];
  quotes: (QuoteSnapshot | undefined)[];
  savedBarsShown: boolean[];
};

type ClearedShownChart = {
  chartCalls: ChartCalls;
  session: ClearedChartSession;
  sessionCalls: SessionCalls;
};

const emptyChartCalls = (): ChartCalls => ({ symbols: [], replacements: [] });

const emptySessionCalls = (): SessionCalls => ({
  latestCandles: [],
  snapshots: [],
  instruments: [],
  quotes: [],
  savedBarsShown: [],
});

/** Resolves actions the way the field store's setters do, recording every value written. */
const recordSetter = <T>(recorded: T[], initial: T): ((action: SetStateAction<T>) => void) => {
  let current = initial;
  return (action: SetStateAction<T>) => {
    current = typeof action === 'function' ? (action as (previous: T) => T)(current) : action;
    recorded.push(current);
  };
};

/**
 * The chart calls emptying a shown chart makes: only these two of the controller belong to this rule, so
 * the fake is checked against their real signatures and handed over as the controller it stands in for.
 */
const fakeController = (calls: ChartCalls): ShownChartController => {
  const controller: Pick<ShownChartController, 'setSymbol' | 'replaceHistory'> = {
    setSymbol(symbol: string) {
      calls.symbols.push(symbol);
    },
    replaceHistory(candles: readonly Candle[], options?: ReplaceHistoryOptions) {
      calls.replacements.push({ candles, options });
      return true;
    },
  };
  return controller as unknown as ShownChartController;
};

const sessionOf = (calls: SessionCalls): ClearedChartSession => ({
  dataKeyRef: { current: SHOWN_KEY },
  currentSymbol: { current: SHOWN_SYMBOL },
  currentTimeframe: { current: SHOWN_TIMEFRAME },
  latestCandleRef: { current: SHOWN_CANDLE },
  setLatestCandle: recordSetter<Candle | undefined>(calls.latestCandles, undefined),
  setSnapshot: recordSetter<MarketSnapshot>(calls.snapshots, { complete: false, candles: [] }),
  setInstrument: recordSetter<BrokerSymbol | undefined>(calls.instruments, undefined),
  setQuote: recordSetter<QuoteSnapshot | undefined>(calls.quotes, undefined),
  setSavedBarsShown: recordSetter<boolean>(calls.savedBarsShown, false),
});

/** Puts away a chart showing a symbol, giving back the session it emptied and the calls it made. */
const clearedShownChart = (): ClearedShownChart => {
  const chartCalls = emptyChartCalls();
  const sessionCalls = emptySessionCalls();
  const session = sessionOf(sessionCalls);
  clearShownChart({ current: fakeController(chartCalls) }, session);
  return { chartCalls, session, sessionCalls };
};

test('clearShownChart drops the shown symbol, timeframe, data key and candle', () => {
  const { session } = clearedShownChart();

  expect(session.dataKeyRef.current).toBe('');
  expect(session.currentSymbol.current).toBeUndefined();
  expect(session.currentTimeframe.current).toBeUndefined();
  expect(session.latestCandleRef.current).toBeUndefined();
});

test('clearShownChart writes an empty candle, instrument and quote and hides the saved bars', () => {
  const { sessionCalls } = clearedShownChart();

  expect(sessionCalls.latestCandles).toEqual([undefined]);
  expect(sessionCalls.instruments).toEqual([undefined]);
  expect(sessionCalls.quotes).toEqual([undefined]);
  expect(sessionCalls.savedBarsShown).toEqual([false]);
});

test('clearShownChart publishes the empty window: not complete and no candles', () => {
  const { sessionCalls } = clearedShownChart();

  expect(sessionCalls.snapshots).toEqual([{ complete: false, candles: [] }]);
});

test('clearShownChart blanks the chart symbol and resets the chart viewport for an empty series', () => {
  const { chartCalls } = clearedShownChart();

  expect(chartCalls.symbols).toEqual(['']);
  expect(chartCalls.replacements).toEqual([{ candles: [], options: { viewportMode: HistoryViewportMode.Reset } }]);
});

test('clearShownChart empties the session and stops when the chart holds no controller', () => {
  const sessionCalls = emptySessionCalls();
  const session = sessionOf(sessionCalls);

  expect(() => clearShownChart({ current: null }, session)).not.toThrow();

  expect(session.dataKeyRef.current).toBe('');
  expect(sessionCalls.snapshots).toEqual([{ complete: false, candles: [] }]);
});
