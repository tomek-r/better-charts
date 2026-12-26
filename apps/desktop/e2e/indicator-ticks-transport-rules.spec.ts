import { expect, test } from '@playwright/test';

import type { ChartBridge } from '../src/features/bridge/chartBridge';
import { createIndicatorTickSource } from '../src/features/bridge/market/indicatorTicksTransport';
import type {
  IndicatorTicksAnswer,
  IndicatorTicksQuery,
  IndicatorTickSource,
} from '../src/features/chart/engine/indicators/indicatorTickSource';
import type { IndicatorTick, IndicatorTicksPage } from '../src/shared/bridge/types';

type CommandCall = {
  command: string;
  args: Record<string, unknown> | undefined;
};

type EventSubscription = {
  eventName: string;
  hear: (payload: unknown) => void;
};

/** The bridge the transport writes through, and everything the transport asked that bridge for. */
type FakeBridge = {
  port: ChartBridge;
  /** The commands the transport wrote, in the order it wrote them. */
  commands: CommandCall[];
  /** The events the transport registered, in the order it registered them. */
  subscriptions: EventSubscription[];
  /** Refuses every command from now on, as the host does when it cannot answer the route. */
  refuse: (reason: Error) => void;
};

function createFakeBridge(): FakeBridge {
  const commands: CommandCall[] = [];
  const subscriptions: EventSubscription[] = [];
  let commandOutcome: () => Promise<unknown> = () => Promise.resolve();
  return {
    port: {
      invoke<Answer>(command: string, args?: Record<string, unknown>): Promise<Answer> {
        commands.push({ command, args });
        return commandOutcome() as Promise<Answer>;
      },
      listen<Payload>(eventName: string, onPayload: (payload: Payload) => void): Promise<() => void> {
        subscriptions.push({ eventName, hear: (payload) => onPayload(payload as Payload) });
        return Promise.resolve(() => undefined);
      },
    },
    commands,
    subscriptions,
    refuse: (reason) => {
      commandOutcome = () => Promise.reject(reason);
    },
  };
}

type TransportHarness = {
  bridge: FakeBridge;
  source: IndicatorTickSource;
  /** The answers the subscriber of the query's key heard, in the order it heard them. */
  answers: IndicatorTicksAnswer[];
  /** Requests `query` and lets the transport finish the turn that request starts. */
  ask: (query: IndicatorTicksQuery) => Promise<void>;
};

const QUERY: IndicatorTicksQuery = { key: 'ticks-1', fromMs: 1_000, toMs: 2_000, maxTicks: 500 };

const TICKS: IndicatorTick[] = [
  { timeMs: 1_250, bid: '1.10010', ask: '1.10030', last: '1.10020', volume: 3, flags: 2 },
];

const PAGE: IndicatorTicksPage = {
  key: 'ticks-1',
  symbol: 'EURUSD',
  fromMs: 1_000,
  toMs: 2_000,
  complete: false,
  ticks: TICKS,
};

/** Lets every pending turn of the transport run: its listeners register, then its command is written. */
async function settleTransport(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** A tick source over a fake bridge, subscribed on the query's key into `answers`. */
function openTransport(symbol: string | undefined): TransportHarness {
  const bridge = createFakeBridge();
  const source = createIndicatorTickSource(() => symbol, bridge.port);
  const answers: IndicatorTicksAnswer[] = [];
  source.subscribe(QUERY.key, (answer) => {
    answers.push(answer);
  });
  return {
    bridge,
    source,
    answers,
    ask: async (query) => {
      source.request(query);
      await settleTransport();
    },
  };
}

/** Hands `payload` to every listener the transport registered on `eventName`. */
function answerOn(transport: TransportHarness, eventName: string, payload: unknown): void {
  for (const subscription of transport.bridge.subscriptions) {
    if (subscription.eventName === eventName) {
      subscription.hear(payload);
    }
  }
}

test('a request writes the route command with the query as the host arguments', async () => {
  const transport = openTransport('EURUSD');

  await transport.ask(QUERY);

  expect(transport.bridge.commands).toEqual([
    {
      command: 'request_indicator_ticks',
      args: { key: 'ticks-1', symbol: 'EURUSD', fromMs: 1_000, toMs: 2_000, maxTicks: 500 },
    },
  ]);
});

test('the transport listens once for the page and the refusal events of the host', async () => {
  const transport = openTransport('EURUSD');

  await transport.ask(QUERY);
  transport.source.subscribe('ticks-2', () => undefined);
  await settleTransport();

  expect(transport.bridge.subscriptions.map((subscription) => subscription.eventName)).toEqual([
    'indicator-ticks',
    'indicator-ticks-unavailable',
  ]);
});

test('a page the host publishes reaches the read of its key as the page answer', async () => {
  const transport = openTransport('EURUSD');
  await transport.ask(QUERY);

  answerOn(transport, 'indicator-ticks', PAGE);

  expect(transport.answers).toEqual([{ kind: 'page', fromMs: 1_000, toMs: 2_000, complete: false, ticks: TICKS }]);
});

test('a refusal the host publishes reaches the read of its key as the unavailable answer', async () => {
  const transport = openTransport('EURUSD');
  await transport.ask(QUERY);

  answerOn(transport, 'indicator-ticks-unavailable', { key: 'ticks-1' });

  expect(transport.answers).toEqual([{ kind: 'unavailable' }]);
});

test('a read before the chart resolved its symbol hears the unavailable answer', async () => {
  const transport = openTransport(undefined);

  await transport.ask(QUERY);

  expect(transport.answers).toEqual([{ kind: 'unavailable' }]);
  expect(transport.bridge.commands).toEqual([]);
});

test('a command the host refuses hears the unavailable answer', async () => {
  const transport = openTransport('EURUSD');
  transport.bridge.refuse(new Error('history reader offline'));

  await transport.ask(QUERY);

  expect(transport.answers).toEqual([{ kind: 'unavailable' }]);
});
