import { expect, test } from '@playwright/test';

import type { ChartBridge } from '../src/features/bridge/chartBridge';
import { createKeyedReadSource, type KeyedReadRoute } from '../src/features/bridge/market/keyedReadRoute';
import type { KeyedReadSource } from '../src/features/chart/engine/indicators/keyedReadSource';

// The route closes over the bridge port alone, so its rules run here with no chart and no page.

type ProbeQuery = { readonly key: string; readonly symbol?: string };
type ProbePage = { readonly key: string; readonly price: number };
type ProbeAnswer = string;
type ProbeRoute = KeyedReadRoute<ProbeQuery, ProbePage, ProbeAnswer>;

const probeCommand = 'probe_read';
const pageChannel = 'probe://page';
const refusalChannel = 'probe://refusal';
const refusalAnswer = 'the route refused the read';
const chartOwnSymbol = 'CHART';

type Registration = {
  readonly eventName: string;
  readonly onPayload: (payload: unknown) => void;
};

type Invocation = {
  readonly command: string;
  readonly args: Record<string, unknown> | undefined;
};

type FakeBridge = {
  readonly bridge: ChartBridge;
  readonly registrations: Registration[];
  readonly invocations: Invocation[];
  readonly emit: (eventName: string, payload: unknown) => void;
};

/** `invoke-refused` is a host that cannot read the command's key. */
type BridgeFault = 'none' | 'invoke-refused';

function createFakeBridge(fault: BridgeFault = 'none'): FakeBridge {
  const registrations: Registration[] = [];
  const invocations: Invocation[] = [];
  const bridge: ChartBridge = {
    invoke<Answer>(command: string, args?: Record<string, unknown>): Promise<Answer> {
      invocations.push({ command, args });
      if (fault === 'invoke-refused') {
        return Promise.reject(new Error('the bridge refused the command'));
      }
      return Promise.resolve(undefined as unknown as Answer);
    },
    listen<Payload>(eventName: string, onPayload: (payload: Payload) => void): Promise<() => void> {
      const registration: Registration = { eventName, onPayload: (payload) => onPayload(payload as Payload) };
      registrations.push(registration);
      return Promise.resolve(() => dropRegistration(registration));
    },
  };
  /** Drops the listener, so `registrations` lists exactly the listeners the route still holds. */
  function dropRegistration(registration: Registration): void {
    const index = registrations.indexOf(registration);
    if (index >= 0) {
      registrations.splice(index, 1);
    }
  }
  /** Hands `payload` to every listener the route registered for `eventName`. */
  function emit(eventName: string, payload: unknown): void {
    for (const registration of registrations) {
      if (registration.eventName === eventName) {
        registration.onPayload(payload);
      }
    }
  }
  return { bridge, registrations, invocations, emit };
}

/** The events the route still listens to, in registration order. */
function registeredEvents(bridge: FakeBridge): string[] {
  return bridge.registrations.map((registration) => registration.eventName);
}

/** A route whose command echoes its query and whose queries may name their own symbol. */
function createRoute(namedSymbol?: (query: ProbeQuery) => string | undefined): ProbeRoute {
  const route = {
    command: probeCommand,
    pageEvent: pageChannel,
    refusalEvent: refusalChannel,
    wireArgs: (query: ProbeQuery, symbol: string): Record<string, unknown> => ({ key: query.key, symbol }),
    answerOf: (page: ProbePage): ProbeAnswer => `${page.key}:${page.price}`,
    refusal: refusalAnswer,
  };
  return namedSymbol === undefined ? route : { ...route, namedSymbol };
}

type ProbeListener = {
  readonly heard: ProbeAnswer[];
  readonly leave: () => void;
};

type ProbeSetup = {
  /** The symbol the chart resolved; leaving it out is a chart that resolved none yet. */
  readonly chartSymbol?: () => string | undefined;
  readonly namedSymbol?: ((query: ProbeQuery) => string | undefined) | undefined;
  readonly fault?: BridgeFault | undefined;
};

type Probe = {
  readonly bridge: FakeBridge;
  readonly source: KeyedReadSource<ProbeQuery, ProbeAnswer>;
  /** Subscribes `key` to the source and collects, in order, every answer that listener hears. */
  readonly record: (key: string) => ProbeListener;
};

function createProbe(setup: ProbeSetup = {}): Probe {
  const bridge = createFakeBridge(setup.fault);
  const chartOwn: () => string | undefined = setup.chartSymbol ?? (() => chartOwnSymbol);
  const source = createKeyedReadSource(createRoute(setup.namedSymbol), chartOwn, bridge.bridge);
  return {
    bridge,
    source,
    record: (key) => {
      const heard: ProbeAnswer[] = [];
      return { heard, leave: source.subscribe(key, (answer) => heard.push(answer)) };
    },
  };
}

/**
 * Lets every callback the read's promise chain queued run: a read waits for its two events, then for the command,
 * then for the refusal, so several promise steps are queued one behind the next.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 16; turn += 1) {
    await Promise.resolve();
  }
}

test('a page answer reaches the listeners of its own key and no other', () => {
  const { bridge, record } = createProbe();
  const alpha = record('alpha');
  const beta = record('beta');

  bridge.emit(pageChannel, { key: 'alpha', price: 7 });

  expect(alpha.heard).toEqual(['alpha:7']);
  expect(beta.heard).toEqual([]);
});

test('a refusal event hands the route refusal to the listeners of its key', () => {
  const { bridge, record } = createProbe();
  const gamma = record('gamma');

  bridge.emit(refusalChannel, { key: 'gamma' });

  expect(gamma.heard).toEqual([refusalAnswer]);
});

test('a listener that left hears nothing while the other one on its key still hears', () => {
  const { bridge, record } = createProbe();
  const first = record('delta');
  const second = record('delta');

  first.leave();
  bridge.emit(pageChannel, { key: 'delta', price: 3 });

  expect(first.heard).toEqual([]);
  expect(second.heard).toEqual(['delta:3']);
});

test('an unsubscribe called twice leaves the listener a later subscribe added under that key', () => {
  const { bridge, record } = createProbe();
  const first = record('epsilon');
  first.leave();
  const later = record('epsilon');

  first.leave();
  bridge.emit(pageChannel, { key: 'epsilon', price: 5 });

  expect(first.heard).toEqual([]);
  expect(later.heard).toEqual(['epsilon:5']);
});

test('the two events are registered once however many reads subscribe and request', async () => {
  const { bridge, source, record } = createProbe();
  record('zeta');
  record('eta');

  source.request({ key: 'zeta' });
  source.request({ key: 'eta' });
  await settle();

  expect(bridge.registrations.map((registration) => registration.eventName)).toEqual([pageChannel, refusalChannel]);
  expect(bridge.invocations).toEqual([
    { command: probeCommand, args: { key: 'zeta', symbol: chartOwnSymbol } },
    { command: probeCommand, args: { key: 'eta', symbol: chartOwnSymbol } },
  ]);
});

test('the last read leaving removes both registrations and a later subscribe adds them again', async () => {
  const { bridge, record } = createProbe();
  const sole = record('xi');
  await settle();
  expect(registeredEvents(bridge)).toEqual([pageChannel, refusalChannel]);

  sole.leave();
  await settle();
  expect(registeredEvents(bridge)).toEqual([]);

  record('omicron');
  await settle();
  expect(registeredEvents(bridge)).toEqual([pageChannel, refusalChannel]);
});

test('a query naming its own symbol is read for that symbol instead of the chart one', async () => {
  const { bridge, source } = createProbe({ namedSymbol: (query) => query.symbol });

  source.request({ key: 'theta', symbol: 'OTHER' });
  await settle();

  expect(bridge.invocations).toEqual([{ command: probeCommand, args: { key: 'theta', symbol: 'OTHER' } }]);
});

test('a query naming no symbol is read for the chart symbol', async () => {
  const { bridge, source } = createProbe({ namedSymbol: (query) => query.symbol });

  source.request({ key: 'iota' });
  await settle();

  expect(bridge.invocations).toEqual([{ command: probeCommand, args: { key: 'iota', symbol: chartOwnSymbol } }]);
});

test('a read with no symbol to ask for is refused and never invokes the command', async () => {
  const { bridge, source, record } = createProbe({ chartSymbol: () => undefined });
  const unresolved = record('kappa');

  source.request({ key: 'kappa' });
  await settle();

  expect(unresolved.heard).toEqual([refusalAnswer]);
  expect(bridge.invocations).toEqual([]);
});

test('a refusal for a key nobody listens to reaches no listener', async () => {
  const { bridge, source, record } = createProbe({ chartSymbol: () => undefined });
  const bystander = record('lambda');

  source.request({ key: 'mu' });
  await settle();

  expect(bystander.heard).toEqual([]);
  expect(bridge.invocations).toEqual([]);
});

test('a read the bridge refuses hears the route refusal', async () => {
  const { bridge, source, record } = createProbe({ fault: 'invoke-refused' });
  const refused = record('nu');

  source.request({ key: 'nu' });
  await settle();

  expect(bridge.invocations).toEqual([{ command: probeCommand, args: { key: 'nu', symbol: chartOwnSymbol } }]);
  expect(refused.heard).toEqual([refusalAnswer]);
});
