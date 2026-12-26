// @vitest-environment jsdom
import type { UnlistenFn } from '@tauri-apps/api/event';
import { beforeEach, expect, test, vi } from 'vitest';
import { createChartBridge, type ChartBridge } from '../src/features/bridge/chartBridge';

/** The chart the scoped bridge of these cases belongs to. */
const OWN_CHART = 'chart-1';
/** Another chart of the same window, whose payloads the scoped bridge must leave alone. */
const OTHER_CHART = 'chart-2';
/** The chart event the bridges subscribe to, as the chart engine receives a market snapshot. */
const CHART_EVENT = 'market-snapshot';
/** The command the invoke cases send. */
const COMMAND = 'request_history';
/** The arguments one history request carries; a scoped bridge sends them beside its chart id. */
const COMMAND_ARGS = { symbol: 'EURUSD', timeframe: 'M5', bars: 500 };
/** What the host answers every command with, so a case sees the bridge hand the answer back. */
const HOST_ANSWER = 'history accepted';
/** Two snapshots that tell a payload heard before the cleanup from one published after it. */
const FIRST_SNAPSHOT = { chartId: OWN_CHART, symbol: 'EURUSD', timeframe: 'M5' };
const SECOND_SNAPSHOT = { chartId: OWN_CHART, symbol: 'GBPUSD', timeframe: 'M15' };

/** One chart event as the host delivers it: the name it was published under and its payload. */
interface HostEvent {
  readonly event: string;
  readonly id: number;
  readonly payload: unknown;
}

/** A listener the host holds, exactly as the bridge handed it over. */
type HostListener = (event: HostEvent) => void;

/** The two host seams the bridge reads, faked at the module boundary so every call stays visible. */
const host = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ invoke: host.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: host.listen }));

/** The commands the bridge sent, oldest first, each the exact argument list the host received. */
let sentCommands: unknown[][];
/** The listeners the host holds per event name, as its own registry does. */
let listenersByEvent: Map<string, HostListener[]>;

/** Holds one more listener for an event, the way the host's registry collects them. */
function registerListener(eventName: string, listener: HostListener): void {
  listenersByEvent.set(eventName, [...(listenersByEvent.get(eventName) ?? []), listener]);
}

/** The listeners still held for an event once the host drops the one that unsubscribed. */
function withoutListener(eventName: string, listener: HostListener): HostListener[] {
  return (listenersByEvent.get(eventName) ?? []).filter((each) => each !== listener);
}

beforeEach(() => {
  sentCommands = [];
  listenersByEvent = new Map();
  host.invoke.mockReset();
  host.listen.mockReset();
  host.invoke.mockImplementation((...received: unknown[]) => {
    sentCommands.push(received);
    return Promise.resolve(HOST_ANSWER);
  });
  host.listen.mockImplementation((eventName: string, listener: HostListener) => {
    registerListener(eventName, listener);
    // The cleanup the host answers with drops that one listener, as the host's own unlisten does.
    return Promise.resolve(() => {
      listenersByEvent.set(eventName, withoutListener(eventName, listener));
    });
  });
});

/** Publishes one payload on one event to every listener the host holds for it. */
function publish(eventName: string, payload: unknown): void {
  for (const listener of listenersByEvent.get(eventName) ?? []) {
    listener({ event: eventName, id: 1, payload });
  }
}

/** One bridge listening on one event: what it heard and the cleanup the host handed back. */
interface Subscription {
  /** Every payload the bridge delivered, in the order the host published them. */
  readonly heard: unknown[];
  /** The cleanup the bridge returned, which the chart calls to stop hearing the event. */
  readonly stop: UnlistenFn;
}

/** Subscribes one bridge to an event, collecting every payload it hands to the chart. */
async function subscribe(bridge: ChartBridge, eventName: string): Promise<Subscription> {
  const heard: unknown[] = [];
  const stop = await bridge.listen(eventName, (payload: unknown) => {
    heard.push(payload);
  });
  return { heard, stop };
}

/** One payload the chart filter reads, and whether the chart it is published to hears it. */
interface PayloadShape {
  /** What the payload is, named so a failure says which shape the chart read wrongly. */
  readonly name: string;
  /** The payload the host publishes on the chart event. */
  readonly payload: unknown;
  /** Whether the chart hears it: only a payload naming another chart is dropped. */
  readonly heard: boolean;
}

const PAYLOAD_SHAPES: readonly PayloadShape[] = [
  { name: 'a payload naming this chart', payload: { chartId: OWN_CHART, symbol: 'EURUSD' }, heard: true },
  { name: 'a payload naming another chart', payload: { chartId: OTHER_CHART, symbol: 'EURUSD' }, heard: false },
  { name: 'a payload naming no chart', payload: { symbol: 'EURUSD' }, heard: true },
  { name: 'a payload whose chart id is a number', payload: { chartId: 7, symbol: 'EURUSD' }, heard: true },
  { name: 'a payload whose chart id is null', payload: { chartId: null, symbol: 'EURUSD' }, heard: true },
  { name: 'a payload whose chart id is empty text', payload: { chartId: '', symbol: 'EURUSD' }, heard: false },
  { name: 'a null payload', payload: null, heard: true },
  { name: 'a text payload', payload: CHART_EVENT, heard: true },
  { name: 'a number payload', payload: 42, heard: true },
  { name: 'a list payload', payload: ['EURUSD'], heard: true },
  { name: 'an absent payload', payload: undefined, heard: true },
];

for (const shape of PAYLOAD_SHAPES) {
  test(`a scoped chart ${shape.heard ? 'hears' : 'drops'} ${shape.name}`, async () => {
    const bridge = createChartBridge(OWN_CHART);
    const { heard } = await subscribe(bridge, CHART_EVENT);

    publish(CHART_EVENT, shape.payload);

    expect(heard).toStrictEqual(shape.heard ? [shape.payload] : []);
  });
}

/** The payloads an unscoped chart must hear: one naming it, one naming another chart and one naming none. */
const UNSCOPED_PAYLOADS: readonly unknown[] = [
  { chartId: OWN_CHART, symbol: 'EURUSD' },
  { chartId: OTHER_CHART, symbol: 'EURUSD' },
  { symbol: 'EURUSD' },
];

test('the unscoped chart hears every payload, whichever chart it names', async () => {
  const bridge = createChartBridge();
  const { heard } = await subscribe(bridge, CHART_EVENT);

  for (const payload of UNSCOPED_PAYLOADS) {
    publish(CHART_EVENT, payload);
  }

  expect(heard).toStrictEqual(UNSCOPED_PAYLOADS);
});

test('a scoped bridge sends the caller args with its own chart id beside them', async () => {
  const bridge = createChartBridge(OWN_CHART);

  await expect(bridge.invoke(COMMAND, COMMAND_ARGS)).resolves.toBe(HOST_ANSWER);

  expect(sentCommands).toStrictEqual([[COMMAND, { ...COMMAND_ARGS, chartId: OWN_CHART }]]);
});

test('a scoped bridge sends its chart id alone when the command carries no args', async () => {
  const bridge = createChartBridge(OWN_CHART);

  await bridge.invoke(COMMAND);

  expect(sentCommands).toStrictEqual([[COMMAND, { chartId: OWN_CHART }]]);
});

test('an unscoped bridge sends the caller args untouched and no chart id', async () => {
  const bridge = createChartBridge();

  await expect(bridge.invoke(COMMAND, COMMAND_ARGS)).resolves.toBe(HOST_ANSWER);

  expect(sentCommands).toStrictEqual([[COMMAND, COMMAND_ARGS]]);
});

test('an unscoped bridge sends no arguments at all when the command carries none', async () => {
  const bridge = createChartBridge();

  await bridge.invoke(COMMAND);

  expect(sentCommands).toStrictEqual([[COMMAND]]);
});

test('the cleanup the bridge returns is the host cleanup and silences the chart', async () => {
  const bridge = createChartBridge(OWN_CHART);
  const { heard, stop } = await subscribe(bridge, CHART_EVENT);

  publish(CHART_EVENT, FIRST_SNAPSHOT);
  stop();
  publish(CHART_EVENT, SECOND_SNAPSHOT);

  expect(heard).toStrictEqual([FIRST_SNAPSHOT]);
});
