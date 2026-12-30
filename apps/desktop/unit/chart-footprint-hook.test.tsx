// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode, RefObject } from 'react';
import type { UnlistenFn } from '@tauri-apps/api/event';
import { afterEach, expect, test, vi } from 'vitest';
import type { ChartBridge } from '../src/features/bridge/chartBridge';
import type { VolumeFootprintAppearance } from '../src/features/chart/engine/barStyle/barStyleAppearance';
import type { ChartController } from '../src/features/chart/engine/surface/chartController';
import { useChartFootprint } from '../src/features/footprint/useChartFootprint';
import { ErrorNotificationsProvider } from '../src/shared/ui/notification/ErrorNotifications';

const footprintRequest = vi.hoisted(() => ({ kind: 'footprint-request' }));

vi.mock('../src/features/footprint/footprintRead', () => ({
  readBarFootprint: (bar: unknown) => bar,
}));

vi.mock('../src/features/footprint/chartFootprintRequest', () => ({
  chartFootprintRequest: () => footprintRequest,
}));

afterEach(cleanup);

const SYMBOL = 'EURUSD';
const TIMEFRAME = 'M15';
const OTHER_TIMEFRAME = 'H1';
const TICKS_PER_ROW = 4;

const CHART_FOOTPRINT_EVENT = 'chart-footprint';
const CHART_FOOTPRINT_CLOSED_EVENT = 'chart-footprint-closed';
const CHART_FOOTPRINT_FORMING_EVENT = 'chart-footprint-forming';

const MICROTASK_SETTLE_TURNS = 8;
const FOOTPRINT_APPEARANCE = { style: 'volumeFootprint' } as unknown as VolumeFootprintAppearance;

interface TestBar {
  readonly openMs: number;
  readonly origin: string;
}

const WINDOW_KEPT_BAR: TestBar = { openMs: 1_000, origin: 'window' };
const WINDOW_REPLACED_BAR: TestBar = { openMs: 2_000, origin: 'window' };
const FINISHED_REPLACEMENT_BAR: TestBar = { openMs: 2_000, origin: 'finished' };
const FINISHED_NEW_BAR: TestBar = { openMs: 3_000, origin: 'finished' };

function windowEvent(bars: readonly TestBar[]) {
  return {
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    ticksPerRow: TICKS_PER_ROW,
    bars,
    incompleteBefore: null,
    incomplete: [],
  };
}

function closedEvent(bars: readonly TestBar[], timeframe: string = TIMEFRAME) {
  return { symbol: SYMBOL, timeframe, ticksPerRow: TICKS_PER_ROW, bars };
}

interface PendingListen {
  readonly eventName: string;
  readonly promise: Promise<UnlistenFn>;
  readonly unlisten: () => void;
  stand(): void;
  deliver(payload: unknown): void;
}

function pendingListen(eventName: string, onPayload: (payload: unknown) => void): PendingListen {
  let settle: (unlisten: UnlistenFn) => void = () => undefined;
  const promise = new Promise<UnlistenFn>((resolve) => {
    settle = resolve;
  });
  const unlisten = vi.fn();
  return {
    eventName,
    promise,
    unlisten,
    stand: () => settle(unlisten),
    deliver: onPayload,
  };
}

interface InvokedCommand {
  readonly command: string;
  readonly args: unknown;
}

interface BridgeRecording {
  readonly bridge: ChartBridge;
  readonly commands: InvokedCommand[];
  readonly listens: PendingListen[];
}

/** A bridge whose listeners the test resolves by hand, so it sees exactly which listener stands when. */
function recordingBridge(): BridgeRecording {
  const commands: InvokedCommand[] = [];
  const listens: PendingListen[] = [];
  const bridge = {
    invoke: (command: string, args: unknown) => {
      commands.push({ command, args });
      return Promise.resolve();
    },
    listen: <Payload,>(eventName: string, onPayload: (payload: Payload) => void) => {
      const pending = pendingListen(eventName, (payload) => onPayload(payload as Payload));
      listens.push(pending);
      return pending.promise;
    },
  } as unknown as ChartBridge;
  return { bridge, commands, listens };
}

interface ViewRecording {
  readonly chart: RefObject<ChartController | null>;
  readonly publishedFootprints: unknown[][];
  readonly publishedNotices: unknown[];
  readonly publishedForming: unknown[];
}

function viewRecording(): ViewRecording {
  const publishedFootprints: unknown[][] = [];
  const publishedNotices: unknown[] = [];
  const publishedForming: unknown[] = [];
  const footprints = {
    setFootprints: (bars: unknown[]) => {
      publishedFootprints.push(bars);
    },
    setFormingFootprint: (bar: unknown) => {
      publishedForming.push(bar);
    },
    setNotices: (notices: unknown) => {
      publishedNotices.push(notices);
    },
  };
  return {
    chart: { current: { footprints } as unknown as ChartController },
    publishedFootprints,
    publishedNotices,
    publishedForming,
  };
}

function ChartFootprintScope({ children }: { children: ReactNode }) {
  return <ErrorNotificationsProvider>{children}</ErrorNotificationsProvider>;
}

function renderChartFootprint(recording: BridgeRecording, view: ViewRecording) {
  return renderHook(
    () =>
      useChartFootprint({
        chart: view.chart,
        appearance: FOOTPRINT_APPEARANCE,
        symbol: SYMBOL,
        timeframe: TIMEFRAME,
        bridge: recording.bridge,
      }),
    { wrapper: ChartFootprintScope },
  );
}

function listenNamed(recording: BridgeRecording, eventName: string): PendingListen {
  const listen = recording.listens.find((pending) => pending.eventName === eventName);
  if (listen === undefined) {
    throw new Error(`No listener registered for ${eventName}`);
  }
  return listen;
}

function settingsOf(invocation: InvokedCommand): unknown {
  return (invocation.args as { settings: unknown }).settings;
}

/** Resolves once `turns` queued microtask reactions have run, so every promise chain with awaits has settled. */
function afterMicrotaskTurns(turns: number): Promise<void> {
  if (turns === 0) {
    return Promise.resolve();
  }
  return Promise.resolve().then(() => afterMicrotaskTurns(turns - 1));
}

async function settleBridge(): Promise<void> {
  await act(async () => {
    await afterMicrotaskTurns(MICROTASK_SETTLE_TURNS);
  });
}

async function standAllListens(recording: BridgeRecording): Promise<void> {
  await act(async () => {
    for (const listen of recording.listens) {
      listen.stand();
    }
  });
  await settleBridge();
}

test('the footprint is asked for only after every listener stands', async () => {
  const recording = recordingBridge();
  const view = viewRecording();
  renderChartFootprint(recording, view);
  const windowListen = listenNamed(recording, CHART_FOOTPRINT_EVENT);
  const closedListen = listenNamed(recording, CHART_FOOTPRINT_CLOSED_EVENT);
  const formingListen = listenNamed(recording, CHART_FOOTPRINT_FORMING_EVENT);
  await act(async () => {
    windowListen.stand();
    closedListen.stand();
  });
  await settleBridge();
  expect(recording.commands).toEqual([]);
  await act(async () => {
    formingListen.stand();
  });
  await settleBridge();
  expect(recording.commands).toHaveLength(1);
  expect(recording.commands[0].command).toBe('set_chart_footprint');
  expect(settingsOf(recording.commands[0])).toBe(footprintRequest);
});

test('an effect cleaned up before its listeners stand never turns the footprint on', async () => {
  const recording = recordingBridge();
  const view = viewRecording();
  const hook = renderChartFootprint(recording, view);
  expect(recording.listens).toHaveLength(3);
  hook.unmount();
  await settleBridge();
  expect(recording.commands.map(settingsOf)).toEqual([null]);
  await act(async () => {
    for (const listen of recording.listens) {
      listen.stand();
    }
  });
  await settleBridge();
  expect(recording.commands.map(settingsOf)).toEqual([null]);
  for (const listen of recording.listens) {
    expect(listen.unlisten).toHaveBeenCalledTimes(1);
  }
});

test('a closed event adds the finished bars and replaces the bar of the same openMs', async () => {
  const recording = recordingBridge();
  const view = viewRecording();
  renderChartFootprint(recording, view);
  await standAllListens(recording);
  const windowListen = listenNamed(recording, CHART_FOOTPRINT_EVENT);
  const closedListen = listenNamed(recording, CHART_FOOTPRINT_CLOSED_EVENT);
  act(() => {
    windowListen.deliver(windowEvent([WINDOW_KEPT_BAR, WINDOW_REPLACED_BAR]));
  });
  act(() => {
    closedListen.deliver(closedEvent([FINISHED_REPLACEMENT_BAR, FINISHED_NEW_BAR]));
  });
  expect(view.publishedFootprints).toHaveLength(2);
  expect(view.publishedFootprints[1]).toEqual([WINDOW_KEPT_BAR, FINISHED_REPLACEMENT_BAR, FINISHED_NEW_BAR]);
});

const IGNORED_CLOSED_EVENTS: readonly { readonly scenario: string; readonly payload: unknown }[] = [
  { scenario: 'without bars', payload: closedEvent([]) },
  { scenario: 'of another timeframe', payload: closedEvent([FINISHED_NEW_BAR], OTHER_TIMEFRAME) },
];

for (const ignored of IGNORED_CLOSED_EVENTS) {
  test(`a closed event ${ignored.scenario} hands the view nothing`, async () => {
    const recording = recordingBridge();
    const view = viewRecording();
    renderChartFootprint(recording, view);
    await standAllListens(recording);
    act(() => {
      listenNamed(recording, CHART_FOOTPRINT_CLOSED_EVENT).deliver(ignored.payload);
    });
    await settleBridge();
    expect(view.publishedFootprints).toEqual([]);
    expect(view.publishedNotices).toEqual([]);
    expect(view.publishedForming).toEqual([]);
  });
}
