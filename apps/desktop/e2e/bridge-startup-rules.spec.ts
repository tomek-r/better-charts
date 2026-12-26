import { expect, test } from '@playwright/test';

import { createBridgeStartup, type BridgeStartup } from '../src/features/bridge/bridgeStartup';

type ChartState = {
  readonly candleCount: number;
};

type Deferred<State> = {
  readonly promise: Promise<State>;
  resolve(state: State): void;
  reject(reason: Error): void;
};

type JoinedChart = {
  readonly startup: BridgeStartup;
  readonly read: Deferred<ChartState>;
  readonly handed: ChartState[];
  leave(): void;
};

type JoinWatch = {
  readonly joinedReads: Promise<void>;
  hasResolved(): boolean;
};

type HandOverOrder = {
  name: string;
  settleBeforeRead: boolean;
  candleCount: number;
};

type SettleOrder = {
  name: string;
  first: boolean;
  second: boolean;
};

const PENDING = 'pending';

const handOverOrders: HandOverOrder[] = [
  { name: 'settle after the read answered', settleBeforeRead: false, candleCount: 3 },
  { name: 'settle before the read answered', settleBeforeRead: true, candleCount: 7 },
];

const settleOrders: SettleOrder[] = [
  { name: 'available then unavailable', first: true, second: false },
  { name: 'unavailable then available', first: false, second: true },
];

function createDeferred<State>(): Deferred<State> {
  let resolveState!: (state: State) => void;
  let rejectState!: (reason: Error) => void;
  const promise = new Promise<State>((resolve, reject) => {
    resolveState = resolve;
    rejectState = reject;
  });
  return { promise, resolve: resolveState, reject: rejectState };
}

function startWithJoinedChart(): JoinedChart {
  const startup = createBridgeStartup();
  const read = createDeferred<ChartState>();
  const handed: ChartState[] = [];
  const leave = startup.join(read.promise, (state) => {
    handed.push(state);
  });
  return { startup, read, handed, leave };
}

function watchJoinedReads(startup: BridgeStartup): JoinWatch {
  let resolved = false;
  const joinedReads = startup.joinedReads().then(() => {
    resolved = true;
  });
  return { joinedReads, hasResolved: () => resolved };
}

async function flushMicrotasks(): Promise<void> {
  for (let tick = 0; tick < 5; tick += 1) {
    await Promise.resolve();
  }
}

async function readAvailability(settled: Promise<boolean>): Promise<boolean | typeof PENDING> {
  const pending = flushMicrotasks().then((): typeof PENDING => PENDING);
  return Promise.race<boolean | typeof PENDING>([settled, pending]);
}

test('createBridgeStartup exposes the settled promise, settle, join and joinedReads', () => {
  const startup = createBridgeStartup();
  expect(startup.settled instanceof Promise).toBe(true);
  expect(typeof startup.settle).toBe('function');
  expect(typeof startup.join).toBe('function');
  expect(typeof startup.joinedReads).toBe('function');
});

test('settle resolves settled with the availability it received', async () => {
  for (const available of [true, false]) {
    const startup = createBridgeStartup();
    startup.settle(available);
    expect(await readAvailability(startup.settled), String(available)).toBe(available);
  }
});

test('a joined chart receives its state once startup settled available and its read answered', async () => {
  for (const order of handOverOrders) {
    const chart = startWithJoinedChart();
    expect(typeof chart.leave, order.name).toBe('function');
    if (order.settleBeforeRead) {
      chart.startup.settle(true);
      expect(chart.handed, order.name).toEqual([]);
      chart.read.resolve({ candleCount: order.candleCount });
      await flushMicrotasks();
    } else {
      chart.read.resolve({ candleCount: order.candleCount });
      await flushMicrotasks();
      expect(chart.handed, order.name).toEqual([]);
      chart.startup.settle(true);
    }
    expect(chart.handed, order.name).toEqual([{ candleCount: order.candleCount }]);
  }
});

test('a chart joining after settle receives its state when its read answers', async () => {
  const startup = createBridgeStartup();
  startup.settle(true);
  const read = createDeferred<ChartState>();
  const handed: ChartState[] = [];
  startup.join(read.promise, (state) => {
    handed.push(state);
  });
  expect(handed).toEqual([]);
  read.resolve({ candleCount: 9 });
  await flushMicrotasks();
  expect(handed).toEqual([{ candleCount: 9 }]);
});

test('a read that answered undefined still hands its state over', async () => {
  const startup = createBridgeStartup();
  startup.settle(true);
  const handed: Array<undefined> = [];
  startup.join(Promise.resolve(undefined), (state) => {
    handed.push(state);
  });
  await flushMicrotasks();
  expect(handed).toEqual([undefined]);
});

test('an unavailable startup hands nothing over', async () => {
  const chart = startWithJoinedChart();
  chart.startup.settle(false);
  chart.read.resolve({ candleCount: 5 });
  await flushMicrotasks();
  expect(chart.handed).toEqual([]);
  expect(await readAvailability(chart.startup.settled)).toBe(false);
});

test('only the first settle decides', async () => {
  for (const order of settleOrders) {
    const chart = startWithJoinedChart();
    chart.startup.settle(order.first);
    chart.startup.settle(order.second);
    chart.read.resolve({ candleCount: 2 });
    await flushMicrotasks();
    expect(await readAvailability(chart.startup.settled), order.name).toBe(order.first);
    expect(chart.handed, order.name).toEqual(order.first ? [{ candleCount: 2 }] : []);
  }
});

test('a chart that left before the hand-over keeps onReady silent', async () => {
  const chart = startWithJoinedChart();
  chart.leave();
  chart.startup.settle(true);
  chart.read.resolve({ candleCount: 6 });
  await flushMicrotasks();
  expect(chart.handed).toEqual([]);
});

test('joinedReads waits for every joined read and resolves after one fails', async () => {
  const startup = createBridgeStartup();
  const answered = createDeferred<ChartState>();
  const failed = createDeferred<ChartState>();
  startup.join(answered.promise, () => undefined);
  startup.join(failed.promise, () => undefined);
  const watch = watchJoinedReads(startup);
  await flushMicrotasks();
  expect(watch.hasResolved()).toBe(false);
  answered.resolve({ candleCount: 11 });
  await flushMicrotasks();
  expect(watch.hasResolved()).toBe(false);
  failed.reject(new Error('bridge unreachable'));
  await watch.joinedReads;
  expect(watch.hasResolved()).toBe(true);
});

test('a chart that left stops holding joinedReads', async () => {
  const startup = createBridgeStartup();
  const read = createDeferred<ChartState>();
  const leave = startup.join(read.promise, () => undefined);
  leave();
  const watch = watchJoinedReads(startup);
  await flushMicrotasks();
  expect(watch.hasResolved()).toBe(true);
  read.resolve({ candleCount: 4 });
  await watch.joinedReads;
});
