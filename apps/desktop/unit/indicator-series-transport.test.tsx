// @vitest-environment jsdom
import { expect, test } from 'vitest';
import type { ChartBridge } from '../src/features/bridge/chartBridge';
import { createIndicatorSeriesSource, SERIES_ROUTE } from '../src/features/bridge/market/indicatorSeriesTransport';
import type {
  IndicatorSeriesAnswer,
  IndicatorSeriesQuery,
  IndicatorSeriesSource,
} from '../src/features/chart/engine/indicators/indicatorSeriesSource';
import type { Candle } from '../src/shared/bridge/types';
import { candleOf } from './helpers/tradingData';

/** One command the source sent, with the arguments it carried. */
interface SentCommand {
  readonly command: string;
  readonly args: Record<string, unknown>;
}

/** The simulated host a source talks to: its commands, its registered events and their answers. */
interface HostRig {
  readonly bridge: ChartBridge;
  /** Every command the source sent, oldest first. */
  readonly commands: SentCommand[];
  /** Every event the source registered, oldest first. */
  readonly listened: string[];
  /** The events that have at least one listener now, in registration order. */
  listeningTo(): string[];
  /** Publishes one payload to the listeners of `event`, the way the host does. */
  publish(event: string, payload: unknown): void;
  /** Makes every command the source sends from now on fail, as a host refusing the series does. */
  failCommands(reason: string): void;
  /** Lets every queued promise job of the source run: its registration, the command it gates, its answer. */
  settle(): Promise<void>;
}

/** Every answer that reached one read, with the way to stop it hearing more. */
interface Heard {
  readonly answers: IndicatorSeriesAnswer[];
  readonly stop: () => void;
}

/** One read that names its own symbol, and what the chart had resolved when it asked. */
interface NamedSymbolCase {
  readonly name: string;
  readonly chartSymbol: string | undefined;
}

/** The read an M5 indicator sends for 300 bars older than the last bar it holds. */
const OLDER_M5_BARS_QUERY: IndicatorSeriesQuery = {
  key: 'rsi:5:1',
  timeframe: 'M5',
  bars: 300,
  beforeMs: 1_700_000_000_000,
};

/** The same read naming the symbol it wants, which the EA answers only when the session negotiated it. */
const NAMED_SYMBOL_QUERY: IndicatorSeriesQuery = { ...OLDER_M5_BARS_QUERY, symbol: 'GBPUSD' };

/** A read of the newest bars: a null anchor, which asks the host for the newest candles. */
const NEWEST_M15_QUERY: IndicatorSeriesQuery = { key: 'atr:15:1', timeframe: 'M15', bars: 64, beforeMs: null };

/** The arguments the route wires for a read of the symbol the chart holds. */
const CHART_SYMBOL_SERIES_ARGS = {
  key: 'rsi:5:1',
  symbol: 'EURUSD',
  timeframe: 'M5',
  bars: 300,
  beforeMs: 1_700_000_000_000,
};

/** The arguments the route wires for a read naming its own symbol: that symbol rides the wire instead. */
const NAMED_SYMBOL_SERIES_ARGS = {
  key: 'rsi:5:1',
  symbol: 'GBPUSD',
  timeframe: 'M5',
  bars: 300,
  beforeMs: 1_700_000_000_000,
};

/** The arguments the route wires for a read of the newest candles: a null anchor travels as null. */
const NEWEST_CANDLES_ARGS = { key: 'atr:15:1', symbol: 'EURUSD', timeframe: 'M15', bars: 64, beforeMs: null };

/** The one command a read of the chart symbol sends. */
const CHART_SYMBOL_COMMAND: SentCommand = { command: 'request_indicator_series', args: CHART_SYMBOL_SERIES_ARGS };

/** The one command a read naming its own symbol sends. */
const NAMED_SYMBOL_COMMAND: SentCommand = { command: 'request_indicator_series', args: NAMED_SYMBOL_SERIES_ARGS };

/** The one command a read of the newest candles sends. */
const NEWEST_CANDLES_COMMAND: SentCommand = { command: 'request_indicator_series', args: NEWEST_CANDLES_ARGS };

/** One MT5 candle as the wire carries it: snake_case time and volumes the route normalizes. */
const RAW_CANDLE = {
  time_ms: 1_700_000_000_000,
  open: '1.08500',
  high: '1.08600',
  low: '1.08400',
  close: '1.08550',
  tick_volume: 120,
  spread: 7,
  real_volume: 90,
};

/** The same candle as the indicator hears it: camelCase fields, prices kept as decimal strings. */
const NORMALIZED_CANDLE: Candle = candleOf({
  timeMs: 1_700_000_000_000,
  open: '1.08500',
  high: '1.08600',
  low: '1.08400',
  close: '1.08550',
  tickVolume: 120,
  spread: 7,
  realVolume: 90,
});

/** The page the host publishes for the anchored read: the whole page asked for, from that anchor. */
const CHART_SYMBOL_PAGE = {
  key: 'rsi:5:1',
  symbol: 'EURUSD',
  timeframe: 'M5',
  complete: true,
  beforeMs: 1_700_000_000_000,
  candles: [RAW_CANDLE],
};

/** The page the host publishes for the newest read: fewer candles than asked for, and no anchor. */
const NEWEST_CANDLES_PAGE = {
  key: 'atr:15:1',
  symbol: 'EURUSD',
  timeframe: 'M15',
  complete: false,
  beforeMs: null,
  candles: [RAW_CANDLE],
};

/** The page of a read the broker held no bar older than the anchor for. */
const NO_CANDLES_PAGE = { ...CHART_SYMBOL_PAGE, candles: [] };

/** What the anchored read hears: the page as the indicator takes it, its wire fields dropped. */
const CHART_SYMBOL_PAGE_ANSWER: IndicatorSeriesAnswer = {
  kind: 'page',
  beforeMs: 1_700_000_000_000,
  complete: true,
  candles: [NORMALIZED_CANDLE],
};

/** What the newest read hears: no anchor, and fewer candles than it asked for. */
const NEWEST_CANDLES_ANSWER: IndicatorSeriesAnswer = {
  kind: 'page',
  beforeMs: null,
  complete: false,
  candles: [NORMALIZED_CANDLE],
};

/** What a read of an empty page hears: the anchor and completeness it asked under, and no candle. */
const NO_CANDLES_ANSWER: IndicatorSeriesAnswer = {
  kind: 'page',
  beforeMs: 1_700_000_000_000,
  complete: true,
  candles: [],
};

/** The payload of the unavailable event of a read the EA could not answer. */
const REFUSED_SERIES_EVENT = {
  key: 'rsi:5:1',
  symbol: 'EURUSD',
  timeframe: 'M5',
  message: 'the EA holds no history for that series',
};

/** The reads that name their own symbol, before and after the chart resolved its own. */
const NAMED_SYMBOL_CASES: readonly NamedSymbolCase[] = [
  { name: 'before the chart resolved its own', chartSymbol: undefined },
  { name: 'over the symbol the chart holds', chartSymbol: 'EURUSD' },
];

/** Stores a listener typed by its payload as one the untyped wire can hand a payload to. */
function untypedListener<Payload>(onPayload: (payload: Payload) => void): (payload: unknown) => void {
  return (payload) => onPayload(payload as Payload);
}

/**
 * A host that keeps every command and event of one test: a command it accepts stays unanswered, because the
 * route reads no reply of it, and a command a test fails rejects as a host refusing the read does.
 */
function createHostRig(): HostRig {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const commands: SentCommand[] = [];
  const listened: string[] = [];
  let commandFailure: string | undefined;

  const bridge: ChartBridge = {
    invoke<Answer>(command: string, args?: Record<string, unknown>): Promise<Answer> {
      commands.push({ command, args: args ?? {} });
      if (commandFailure !== undefined) {
        return Promise.reject(new Error(commandFailure));
      }
      return Promise.resolve(undefined as unknown as Answer);
    },
    listen<Payload>(eventName: string, onPayload: (payload: Payload) => void): Promise<() => void> {
      listened.push(eventName);
      const listener = untypedListener(onPayload);
      const registered = listeners.get(eventName) ?? new Set<(payload: unknown) => void>();
      registered.add(listener);
      listeners.set(eventName, registered);
      return Promise.resolve(() => {
        registered.delete(listener);
      });
    },
  };

  return {
    bridge,
    commands,
    listened,
    listeningTo() {
      return [...listeners].filter(([, registered]) => registered.size > 0).map(([event]) => event);
    },
    publish(event, payload) {
      for (const listener of listeners.get(event) ?? []) {
        listener(payload);
      }
    },
    failCommands(reason) {
      commandFailure = reason;
    },
    async settle() {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    },
  };
}

/**
 * Starts the read of the older M5 bars on a chart that holds EURUSD, with its listener attached, and lets the
 * source settle, so the test can publish or stop before it checks what was heard.
 */
async function startOlderBarsRead(): Promise<{ rig: HostRig; heard: Heard }> {
  const rig = createHostRig();
  const source = createIndicatorSeriesSource(() => 'EURUSD', rig.bridge);
  const heard = listenTo(source, OLDER_M5_BARS_QUERY.key);
  source.request(OLDER_M5_BARS_QUERY);
  await rig.settle();
  return { rig, heard };
}

/** Subscribes a listener that keeps every answer for `key` of `source`. */
function listenTo(source: IndicatorSeriesSource, key: string): Heard {
  const answers: IndicatorSeriesAnswer[] = [];
  return {
    answers,
    stop: source.subscribe(key, (answer) => {
      answers.push(answer);
    }),
  };
}

test('the series route names its command and its two events and refuses with an unread series', () => {
  expect(SERIES_ROUTE.command).toBe('request_indicator_series');
  expect(SERIES_ROUTE.pageEvent).toBe('indicator-series');
  expect(SERIES_ROUTE.refusalEvent).toBe('indicator-series-unavailable');
  expect(SERIES_ROUTE.refusal).toStrictEqual({ kind: 'unavailable' });
});

test('the route wires a read naming its own symbol with that symbol', () => {
  expect(SERIES_ROUTE.wireArgs(NAMED_SYMBOL_QUERY, 'EURUSD')).toStrictEqual(NAMED_SYMBOL_SERIES_ARGS);
});

test('the route wires a read naming no symbol with the symbol of the chart, and a null anchor as null', () => {
  expect(SERIES_ROUTE.wireArgs(OLDER_M5_BARS_QUERY, 'EURUSD')).toStrictEqual(CHART_SYMBOL_SERIES_ARGS);
  expect(SERIES_ROUTE.wireArgs(NEWEST_M15_QUERY, 'EURUSD')).toStrictEqual(NEWEST_CANDLES_ARGS);
});

test('the route names the symbol of a read that names one, and none for a read that names none', () => {
  expect(SERIES_ROUTE.namedSymbol?.(NAMED_SYMBOL_QUERY)).toBe('GBPUSD');
  expect(SERIES_ROUTE.namedSymbol?.(OLDER_M5_BARS_QUERY)).toBeUndefined();
});

test('the route answers a page with its anchor, its completeness and its normalized candles', () => {
  expect(SERIES_ROUTE.answerOf(NEWEST_CANDLES_PAGE)).toStrictEqual(NEWEST_CANDLES_ANSWER);
});

test('the route answers a page of no candles as a page with none', () => {
  expect(SERIES_ROUTE.answerOf(NO_CANDLES_PAGE)).toStrictEqual(NO_CANDLES_ANSWER);
});

test('a read asks the series command for the symbol of the chart, keyed and anchored', async () => {
  const rig = createHostRig();
  const source = createIndicatorSeriesSource(() => 'EURUSD', rig.bridge);

  source.request(OLDER_M5_BARS_QUERY);
  await rig.settle();

  expect(rig.commands).toStrictEqual([CHART_SYMBOL_COMMAND]);
});

for (const named of NAMED_SYMBOL_CASES) {
  test(`a read naming its own symbol asks for it ${named.name}`, async () => {
    const rig = createHostRig();
    const source = createIndicatorSeriesSource(() => named.chartSymbol, rig.bridge);

    source.request(NAMED_SYMBOL_QUERY);
    await rig.settle();

    expect(rig.commands).toStrictEqual([NAMED_SYMBOL_COMMAND]);
  });
}

test('a read before the chart knows its symbol is answered unavailable and sent nowhere', async () => {
  const rig = createHostRig();
  const source = createIndicatorSeriesSource(() => undefined, rig.bridge);
  const heard = listenTo(source, OLDER_M5_BARS_QUERY.key);

  source.request(OLDER_M5_BARS_QUERY);
  await rig.settle();

  expect(heard.answers).toStrictEqual([{ kind: 'unavailable' }]);
  expect(rig.commands).toStrictEqual([]);
});

test('the series page event answers the read that asked under its key, and no other', async () => {
  const rig = createHostRig();
  const source = createIndicatorSeriesSource(() => 'EURUSD', rig.bridge);
  const anchored = listenTo(source, OLDER_M5_BARS_QUERY.key);
  const newest = listenTo(source, NEWEST_M15_QUERY.key);

  source.request(OLDER_M5_BARS_QUERY);
  source.request(NEWEST_M15_QUERY);
  await rig.settle();
  rig.publish('indicator-series', CHART_SYMBOL_PAGE);

  expect(anchored.answers).toStrictEqual([CHART_SYMBOL_PAGE_ANSWER]);
  expect(newest.answers).toStrictEqual([]);

  rig.publish('indicator-series', NEWEST_CANDLES_PAGE);

  expect(anchored.answers).toStrictEqual([CHART_SYMBOL_PAGE_ANSWER]);
  expect(newest.answers).toStrictEqual([NEWEST_CANDLES_ANSWER]);
});

test('the unavailable event answers the read that asked with an unread series', async () => {
  const { rig, heard } = await startOlderBarsRead();
  rig.publish('indicator-series-unavailable', REFUSED_SERIES_EVENT);

  expect(heard.answers).toStrictEqual([{ kind: 'unavailable' }]);
});

test('a command the host rejects answers the read with an unread series', async () => {
  const rig = createHostRig();
  const source = createIndicatorSeriesSource(() => 'EURUSD', rig.bridge);
  const heard = listenTo(source, OLDER_M5_BARS_QUERY.key);
  rig.failCommands('the host could not read that series');

  source.request(OLDER_M5_BARS_QUERY);
  await rig.settle();

  expect(heard.answers).toStrictEqual([{ kind: 'unavailable' }]);
});

test('a read that stopped listening hears no answer published afterwards', async () => {
  const { rig, heard } = await startOlderBarsRead();
  heard.stop();
  rig.publish('indicator-series', CHART_SYMBOL_PAGE);

  expect(heard.answers).toStrictEqual([]);
});

test('every read of the source shares one registration of the two series events', async () => {
  const rig = createHostRig();
  const source = createIndicatorSeriesSource(() => 'EURUSD', rig.bridge);
  listenTo(source, OLDER_M5_BARS_QUERY.key);
  listenTo(source, NEWEST_M15_QUERY.key);

  source.request(OLDER_M5_BARS_QUERY);
  source.request(NEWEST_M15_QUERY);
  await rig.settle();

  expect(rig.listened).toStrictEqual(['indicator-series', 'indicator-series-unavailable']);
  expect(rig.commands).toStrictEqual([CHART_SYMBOL_COMMAND, NEWEST_CANDLES_COMMAND]);
});

test('the last read leaving removes both events, and a later read registers them again', async () => {
  const rig = createHostRig();
  const source = createIndicatorSeriesSource(() => 'EURUSD', rig.bridge);
  const first = listenTo(source, OLDER_M5_BARS_QUERY.key);
  source.request(OLDER_M5_BARS_QUERY);
  await rig.settle();

  first.stop();

  expect(rig.listeningTo()).toStrictEqual([]);

  const second = listenTo(source, OLDER_M5_BARS_QUERY.key);
  source.request(OLDER_M5_BARS_QUERY);
  await rig.settle();

  expect(rig.listeningTo()).toStrictEqual([SERIES_ROUTE.pageEvent, SERIES_ROUTE.refusalEvent]);

  rig.publish(SERIES_ROUTE.pageEvent, CHART_SYMBOL_PAGE);

  expect(second.answers).toStrictEqual([CHART_SYMBOL_PAGE_ANSWER]);
});

test('one of two reads leaving keeps both events and the other still hears its page', async () => {
  const rig = createHostRig();
  const source = createIndicatorSeriesSource(() => 'EURUSD', rig.bridge);
  const older = listenTo(source, OLDER_M5_BARS_QUERY.key);
  const newest = listenTo(source, NEWEST_M15_QUERY.key);
  older.stop();
  await rig.settle();

  expect(rig.listeningTo()).toStrictEqual([SERIES_ROUTE.pageEvent, SERIES_ROUTE.refusalEvent]);
  rig.publish(SERIES_ROUTE.pageEvent, NEWEST_CANDLES_PAGE);

  expect(newest.answers).toStrictEqual([NEWEST_CANDLES_ANSWER]);
});

test('a read that leaves before its events finish registering leaves none once settled', async () => {
  const rig = createHostRig();
  const source = createIndicatorSeriesSource(() => 'EURUSD', rig.bridge);
  const heard = listenTo(source, OLDER_M5_BARS_QUERY.key);

  heard.stop();
  await rig.settle();

  expect(rig.listeningTo()).toStrictEqual([]);
});

test('stopping a read twice does not silence a newer read of the same key', async () => {
  const rig = createHostRig();
  const source = createIndicatorSeriesSource(() => 'EURUSD', rig.bridge);
  const first = listenTo(source, OLDER_M5_BARS_QUERY.key);
  first.stop();
  const second = listenTo(source, OLDER_M5_BARS_QUERY.key);
  first.stop();
  source.request(OLDER_M5_BARS_QUERY);
  await rig.settle();
  rig.publish(SERIES_ROUTE.pageEvent, CHART_SYMBOL_PAGE);

  expect(second.answers).toStrictEqual([CHART_SYMBOL_PAGE_ANSWER]);
});
