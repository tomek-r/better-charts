// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode, RefObject } from 'react';
import type { UnlistenFn } from '@tauri-apps/api/event';
import { afterEach, expect, test, vi } from 'vitest';
import type { ChartBridge } from '../src/features/bridge/chartBridge';
import type { VolumeFootprintAppearance } from '../src/features/chart/engine/barStyle/barStyleAppearance';
import { NO_FOOTPRINT_NOTICES } from '../src/features/chart/engine/legend/footprintNotice';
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
const OTHER_SYMBOL = 'GBPUSD';
const TIMEFRAME = 'M15';
const OTHER_TIMEFRAME = 'H1';
const TICKS_PER_ROW = 4;

const CHART_FOOTPRINT_EVENT = 'chart-footprint';
const CHART_FOOTPRINT_CLOSED_EVENT = 'chart-footprint-closed';
const CHART_FOOTPRINT_FORMING_EVENT = 'chart-footprint-forming';

const MICROTASK_SETTLE_TURNS = 8;
const FOOTPRINT_APPEARANCE = { style: 'volumeFootprint' } as unknown as VolumeFootprintAppearance;
/** The same style with another colour, as a colour edit or a theme switch hands the hook a new appearance object. */
const RECOLOURED_FOOTPRINT_APPEARANCE = {
  style: 'volumeFootprint',
  sellColor: '#5cc4b4',
} as unknown as VolumeFootprintAppearance;

interface TestBar {
  readonly openMs: number;
  readonly origin: string;
}

const WINDOW_KEPT_BAR: TestBar = { openMs: 1_000, origin: 'window' };
const WINDOW_REPLACED_BAR: TestBar = { openMs: 2_000, origin: 'window' };
const FINISHED_REPLACEMENT_BAR: TestBar = { openMs: 2_000, origin: 'finished' };
const FINISHED_NEW_BAR: TestBar = { openMs: 3_000, origin: 'finished' };

function windowEvent(bars: readonly TestBar[], symbol: string = SYMBOL) {
  return {
    symbol,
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

/** What the hook is rendered for: the bar style's appearance, the symbol the chart shows and its timeframe. */
interface FootprintHookProps {
  readonly appearance: VolumeFootprintAppearance | null;
  readonly symbol: string | undefined;
  readonly timeframe: string | undefined;
}

/** The props of a chart that shows the footprint style on a known symbol and timeframe. */
const STANDING_PROPS: FootprintHookProps = {
  appearance: FOOTPRINT_APPEARANCE,
  symbol: SYMBOL,
  timeframe: TIMEFRAME,
};

/** The standing props with `overrides` laid over them, so one case can turn the style, symbol or timeframe off. */
function propsWith(overrides: Partial<FootprintHookProps>): FootprintHookProps {
  return Object.assign({ ...STANDING_PROPS }, overrides);
}

function renderChartFootprint(
  recording: BridgeRecording,
  view: ViewRecording,
  overrides: Partial<FootprintHookProps> = {},
) {
  return renderHook(
    (current: FootprintHookProps) =>
      useChartFootprint({
        chart: view.chart,
        appearance: current.appearance,
        symbol: current.symbol,
        timeframe: current.timeframe,
        bridge: recording.bridge,
      }),
    { wrapper: ChartFootprintScope, initialProps: propsWith(overrides) },
  );
}

/** The listener `eventName` stands on: a fresh activation registers its own, so the newest registered is it. */
function listenNamed(recording: BridgeRecording, eventName: string): PendingListen {
  let standing: PendingListen | undefined;
  for (const pending of recording.listens) {
    if (pending.eventName === eventName) {
      standing = pending;
    }
  }
  if (standing === undefined) {
    throw new Error(`No listener registered for ${eventName}`);
  }
  return standing;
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

/** Renders the hook on the standing props and stands every listener the footprint registers. */
async function renderStandingFootprint() {
  const recording = recordingBridge();
  const view = viewRecording();
  const hook = renderChartFootprint(recording, view);
  await standAllListens(recording);
  return { recording, view, hook };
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

test('a new appearance asking for the same request turns nothing off and on again', async () => {
  const recording = recordingBridge();
  const view = viewRecording();
  const hook = renderChartFootprint(recording, view);
  await standAllListens(recording);
  const listensBefore = recording.listens.length;
  expect(recording.commands.map(settingsOf)).toEqual([footprintRequest]);

  hook.rerender(propsWith({ appearance: RECOLOURED_FOOTPRINT_APPEARANCE }));
  await settleBridge();

  // A recolour asks the host for the same request: the listeners stay standing, the host is not asked again and
  // the columns it painted stay painted.
  expect(recording.listens).toHaveLength(listensBefore);
  expect(recording.commands.map(settingsOf)).toEqual([footprintRequest]);
  expect(view.publishedFootprints).toEqual([]);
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

const UNPAINTED_CASES: readonly { readonly scenario: string; readonly props: Partial<FootprintHookProps> }[] = [
  { scenario: 'no appearance', props: { appearance: null } },
  { scenario: 'no symbol', props: { symbol: undefined } },
  { scenario: 'no timeframe', props: { timeframe: undefined } },
];

for (const unpainted of UNPAINTED_CASES) {
  test(`with ${unpainted.scenario} the footprint is never asked for, listened to or painted`, async () => {
    const recording = recordingBridge();
    const view = viewRecording();
    const hook = renderChartFootprint(recording, view, unpainted.props);
    await settleBridge();
    expect(recording.listens).toEqual([]);
    expect(recording.commands).toEqual([]);
    hook.unmount();
    await settleBridge();
    expect(recording.commands).toEqual([]);
    expect(view.publishedFootprints).toEqual([]);
    expect(view.publishedNotices).toEqual([]);
  });
}

test('turning the footprint style off stops the host and clears the paint', async () => {
  const { recording, view, hook } = await renderStandingFootprint();
  hook.rerender(propsWith({ appearance: null }));
  await settleBridge();
  expect(recording.commands.map(settingsOf)).toEqual([footprintRequest, null]);
  for (const listen of recording.listens) {
    expect(listen.unlisten).toHaveBeenCalledTimes(1);
  }
  expect(view.publishedFootprints).toEqual([[]]);
  expect(view.publishedNotices).toEqual([NO_FOOTPRINT_NOTICES]);
});

test('a new symbol asks the host again, drops the old listeners and clears the old paint', async () => {
  const { recording, view, hook } = await renderStandingFootprint();
  const firstListens = [...recording.listens];
  hook.rerender(propsWith({ symbol: OTHER_SYMBOL }));
  await settleBridge();
  expect(recording.commands.map(settingsOf)).toEqual([footprintRequest, null]);
  for (const listen of firstListens) {
    expect(listen.unlisten).toHaveBeenCalledTimes(1);
  }
  await standAllListens(recording);
  expect(recording.commands.map(settingsOf)).toEqual([footprintRequest, null, footprintRequest]);
  expect(view.publishedFootprints).toEqual([[]]);
  expect(view.publishedNotices).toEqual([NO_FOOTPRINT_NOTICES]);

  const windowListen = listenNamed(recording, CHART_FOOTPRINT_EVENT);
  act(() => {
    windowListen.deliver(windowEvent([WINDOW_KEPT_BAR], SYMBOL));
  });
  expect(view.publishedFootprints).toEqual([[]]);
  act(() => {
    windowListen.deliver(windowEvent([WINDOW_KEPT_BAR], OTHER_SYMBOL));
  });
  expect(view.publishedFootprints).toEqual([[], [WINDOW_KEPT_BAR]]);
});

test('a new timeframe asks the host again and clears the paint', async () => {
  const { recording, view, hook } = await renderStandingFootprint();
  hook.rerender(propsWith({ timeframe: OTHER_TIMEFRAME }));
  await settleBridge();
  expect(view.publishedFootprints).toEqual([[]]);
  await standAllListens(recording);
  expect(recording.commands.map(settingsOf)).toEqual([footprintRequest, null, footprintRequest]);
});
