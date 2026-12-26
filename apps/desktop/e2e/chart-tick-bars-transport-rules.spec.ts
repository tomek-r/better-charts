import { expect, test } from '@playwright/test';

import type { ChartBridge } from '../src/features/bridge/chartBridge';
import {
  CHART_TICK_BARS_EVENT,
  createChartTickBarsPort,
  type ChartTickBarsPort,
  type ChartTickBarsRequest,
} from '../src/features/bridge/market/chartTickBarsTransport';
import type { TickGrouping } from '../src/shared/bridge/chartIntervals';
import type { ChartTickBarsEvent } from '../src/shared/bridge/types';

type BridgeInvocation = {
  command: string;
  args: Record<string, unknown> | undefined;
};

type ListenRegistration = {
  eventName: string;
  unlistenCalls: number;
  deliver: (payload: ChartTickBarsEvent) => void;
  resolve: () => void;
  reject: (reason: Error) => void;
};

type GroupingCase = {
  name: string;
  grouping: TickGrouping;
  expectedGrouping: { kind: TickGrouping['kind']; count: number };
};

// Each listen stays pending until the test settles its registration, so show's wait is observable.
class FakeChartBridge implements ChartBridge {
  readonly invocations: BridgeInvocation[] = [];
  readonly listens: ListenRegistration[] = [];

  invoke<Answer>(command: string, args?: Record<string, unknown>): Promise<Answer> {
    this.invocations.push({ command, args });
    return Promise.resolve(undefined as unknown as Answer);
  }

  listen<Payload>(eventName: string, onPayload: (payload: Payload) => void): Promise<() => void> {
    const registration: ListenRegistration = {
      eventName,
      unlistenCalls: 0,
      deliver: (payload) => onPayload(payload as unknown as Payload),
      resolve: () => undefined,
      reject: () => undefined,
    };
    this.listens.push(registration);
    return new Promise<() => void>((resolve, reject) => {
      registration.resolve = () =>
        resolve(() => {
          registration.unlistenCalls += 1;
        });
      registration.reject = (reason) => reject(reason);
    });
  }

  emit(payload: ChartTickBarsEvent): void {
    for (const registration of this.listens) {
      registration.deliver(payload);
    }
  }
}

function createPortUnderTest(): { bridge: FakeChartBridge; port: ChartTickBarsPort } {
  const bridge = new FakeChartBridge();
  return { bridge, port: createChartTickBarsPort(bridge) };
}

function listenAt(bridge: FakeChartBridge, index: number): ListenRegistration {
  const registration = bridge.listens[index];
  if (registration === undefined) {
    throw new Error(`expected listen registration ${index}`);
  }
  return registration;
}

function openingDraw(): ChartTickBarsEvent {
  return {
    chartId: 'chart-1',
    symbol: 'EURUSD',
    interval: 'T10',
    phase: 'opening',
    bars: [{ timeMs: 1760000000000, open: '1.1000', high: '1.1005', low: '1.0995', close: '1.1002', tickVolume: 10 }],
    more: true,
  };
}

const showRequest: ChartTickBarsRequest = {
  symbol: 'EURUSD',
  interval: 'T10',
  grouping: { kind: 'ticks', ticksPerBar: 10 },
  priceBasis: 'bid',
  paneBars: 120,
  newestMs: 1760000000000,
};

const showArgs: Record<string, unknown> = {
  symbol: 'EURUSD',
  interval: 'T10',
  grouping: { kind: 'ticks', count: 10 },
  priceBasis: 'bid',
  paneBars: 120,
  newestMs: 1760000000000,
};

const groupingCases: GroupingCase[] = [
  { name: 'ticks', grouping: { kind: 'ticks', ticksPerBar: 10 }, expectedGrouping: { kind: 'ticks', count: 10 } },
  { name: 'seconds', grouping: { kind: 'seconds', seconds: 5 }, expectedGrouping: { kind: 'seconds', count: 5 } },
  { name: 'range', grouping: { kind: 'range', rangeTicks: 50 }, expectedGrouping: { kind: 'range', count: 50 } },
];

async function expectShowToWaitFor(
  bridge: FakeChartBridge,
  port: ChartTickBarsPort,
  registration: ListenRegistration,
): Promise<void> {
  const showPromise = port.show(showRequest);
  await Promise.resolve();
  expect(bridge.invocations).toEqual([]);
  registration.resolve();
  await showPromise;
  expect(bridge.invocations).toEqual([{ command: 'show_chart_tick_bars', args: showArgs }]);
}

test('CHART_TICK_BARS_EVENT names the chart tick bars event', () => {
  expect(CHART_TICK_BARS_EVENT).toBe('chart-tick-bars');
});

test('show sends the whole tick bars request to the host', async () => {
  const { bridge, port } = createPortUnderTest();
  await port.show(showRequest);
  expect(bridge.invocations).toEqual([{ command: 'show_chart_tick_bars', args: showArgs }]);
});

test('show maps every grouping kind to the count the host groups bars by', async () => {
  for (const groupingCase of groupingCases) {
    const { bridge, port } = createPortUnderTest();
    await port.show({ ...showRequest, grouping: groupingCase.grouping });
    expect(bridge.invocations, groupingCase.name).toEqual([
      { command: 'show_chart_tick_bars', args: { ...showArgs, grouping: groupingCase.expectedGrouping } },
    ]);
  }
});

test('show forwards each price basis including the symbol chart mode', async () => {
  for (const priceBasis of ['bid', 'last', null] as const) {
    const { bridge, port } = createPortUnderTest();
    await port.show({ ...showRequest, priceBasis });
    expect(bridge.invocations, String(priceBasis)).toEqual([
      { command: 'show_chart_tick_bars', args: { ...showArgs, priceBasis } },
    ]);
  }
});

test('show waits for a pending listener registration before invoking the host', async () => {
  const { bridge, port } = createPortUnderTest();
  port.subscribe(() => undefined);
  await expectShowToWaitFor(bridge, port, listenAt(bridge, 0));
});

test('show waits for the latest subscription rather than an earlier settled one', async () => {
  const { bridge, port } = createPortUnderTest();
  port.subscribe(() => undefined);
  listenAt(bridge, 0).resolve();
  port.subscribe(() => undefined);
  await expectShowToWaitFor(bridge, port, listenAt(bridge, 1));
});

test('show still invokes the host when the listener registration rejects', async () => {
  const { bridge, port } = createPortUnderTest();
  port.subscribe(() => undefined);
  const registration = listenAt(bridge, 0);
  registration.reject(new Error('listen failed'));
  await port.show(showRequest);
  expect(bridge.invocations).toEqual([{ command: 'show_chart_tick_bars', args: showArgs }]);
});

test('requestOlder sends the older bar count to the host', async () => {
  for (const olderBars of [0, 1, 40]) {
    const { bridge, port } = createPortUnderTest();
    await port.requestOlder(olderBars);
    expect(bridge.invocations, String(olderBars)).toEqual([
      { command: 'request_older_chart_tick_bars', args: { olderBars } },
    ]);
  }
});

test('stop sends the stop command to the host without arguments', async () => {
  const { bridge, port } = createPortUnderTest();
  await port.stop();
  expect(bridge.invocations).toHaveLength(1);
  expect(bridge.invocations[0]?.command).toBe('stop_chart_tick_bars');
  expect(bridge.invocations[0]?.args).toBeUndefined();
});

test('subscribe listens for the chart tick bars event and forwards each draw', () => {
  const { bridge, port } = createPortUnderTest();
  const draws: ChartTickBarsEvent[] = [];
  port.subscribe((draw) => {
    draws.push(draw);
  });
  expect(bridge.listens).toHaveLength(1);
  const registration = listenAt(bridge, 0);
  expect(registration.eventName).toBe('chart-tick-bars');
  const draw = openingDraw();
  bridge.emit(draw);
  expect(draws).toEqual([draw]);
  expect(draws[0]).toBe(draw);
});

test('unsubscribing stops delivery at once and unlistens after registration settles', async () => {
  const { bridge, port } = createPortUnderTest();
  const draws: ChartTickBarsEvent[] = [];
  const unsubscribe = port.subscribe((draw) => {
    draws.push(draw);
  });
  const registration = listenAt(bridge, 0);
  const draw = openingDraw();
  bridge.emit(draw);
  expect(draws).toEqual([draw]);

  unsubscribe();
  bridge.emit(draw);
  expect(draws).toEqual([draw]);
  expect(registration.unlistenCalls).toBe(0);

  registration.resolve();
  await Promise.resolve();
  expect(registration.unlistenCalls).toBe(1);
});

test('unsubscribing twice unlistens the registration once', async () => {
  const { bridge, port } = createPortUnderTest();
  const unsubscribe = port.subscribe(() => undefined);
  const registration = listenAt(bridge, 0);
  unsubscribe();
  unsubscribe();
  registration.resolve();
  await Promise.resolve();
  expect(registration.unlistenCalls).toBe(1);
});

test('subscribing again ends the previous subscription and draws only reach the new one', async () => {
  const { bridge, port } = createPortUnderTest();
  const firstDraws: ChartTickBarsEvent[] = [];
  const secondDraws: ChartTickBarsEvent[] = [];
  port.subscribe((draw) => {
    firstDraws.push(draw);
  });
  const firstRegistration = listenAt(bridge, 0);
  firstRegistration.resolve();
  const secondUnsubscribe = port.subscribe((draw) => {
    secondDraws.push(draw);
  });
  expect(bridge.listens).toHaveLength(2);
  const secondRegistration = listenAt(bridge, 1);
  await Promise.resolve();
  expect(firstRegistration.unlistenCalls).toBe(1);

  const draw = openingDraw();
  bridge.emit(draw);
  expect(firstDraws).toEqual([]);
  expect(secondDraws).toEqual([draw]);

  secondUnsubscribe();
  secondRegistration.resolve();
  await Promise.resolve();
  expect(secondRegistration.unlistenCalls).toBe(1);
  expect(firstRegistration.unlistenCalls).toBe(1);
});
