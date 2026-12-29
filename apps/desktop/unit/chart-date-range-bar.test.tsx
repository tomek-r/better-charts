// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { ChartDateRangeBar } from '../src/features/chart/dateRange/ChartDateRangeBar';
import { computePresetRange } from '../src/features/chart/dateRange/dateRangeModel';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { ShownRange } from '../src/features/chart/engine/viewport/syncedView';

/** 12:00 broker wall clock on 2 January 2026, the stub's exchange running at UTC+3. */
const FIRST_BAR_SECONDS = Date.UTC(2026, 0, 2, 12, 0) / 1000;
const BAR_SPACING_SECONDS = 300;
const LAST_BAR_SECONDS = FIRST_BAR_SECONDS + 2 * BAR_SPACING_SECONDS;

/** The quick ranges the footer offers, in the order its group shows them. */
const PRESET_LABELS = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'All'];

/** The two tabs of the "Go to" dialog: the Date one comes first and opens the dialog. */
const DATE_TAB = 'Date';
const CUSTOM_RANGE_TAB = 'Custom range';
/** The dialog's tabs, in the order its tablist shows them. */
const TAB_LABELS = [DATE_TAB, CUSTOM_RANGE_TAB];

/** The calendar the From date field opens, and the day of January 2026 the spec picks from it. */
const CALENDAR_LABEL = 'Choose date';
const PICKED_DAY = '2026-01-01';
/** The slot the From time field's half-hour list offers and the spec picks. */
const PICKED_TIME = '09:30';

/** The world the chart, bridge, picks and settings hooks answer from, which the mocks below install. */
const world = vi.hoisted(() => {
  const showRange = vi.fn();
  const goToMoment = vi.fn();
  const state = {
    symbol: 'EURUSD' as string | undefined,
    timeframe: 'M5' as string | undefined,
    zone: 'exchange',
    bars: [] as RenderBar[],
    shownRange: null as ShownRange | null,
    showRange,
    goToMoment,
    requestInterval: vi.fn(),
  };
  const chart = {
    current: {
      getData: () => state.bars,
      clockNowMs: () => Date.UTC(2026, 0, 2, 12, 0),
      afterBarsDrawn: (callback: () => void) => callback(),
      syncedView: { shownRange: () => state.shownRange, showRange, goToMoment },
    },
  };
  const chartState = () => ({ symbol: state.symbol, timeframe: state.timeframe, symbolLoading: false });
  const connection = () => ({
    status: {
      state: 'connected',
      supportedTimeframes: ['M1', 'M5', 'M30', 'H1', 'D1', 'W1'],
      brokerUtcOffsetMinutes: 180,
    },
  });
  return { state, chart, chartState, connection };
});

vi.mock('../src/features/chart/ChartWorkspaceProvider', () => ({
  useChartResources: () => ({ chart: world.chart }),
}));

vi.mock('../src/features/bridge/bridgeSelectors', () => ({
  useBridgeChartState: () => world.chartState(),
  useBridgeConnectionSelector: (selector: (connection: unknown) => unknown) => selector(world.connection()),
}));

vi.mock('../src/features/open-charts/chartPicks', () => ({
  useChartPicks: () => ({ requestInterval: world.state.requestInterval }),
}));

vi.mock('../src/features/chart/chartSettings/ChartSettingsProvider', () => ({
  useChartSettings: () => ({ settings: { timeZone: world.state.zone } }),
}));

/** The three bars of the fixture, opening every five minutes from the first one. */
function barsFixture(): RenderBar[] {
  return [0, 1, 2].map((index) => ({
    time: FIRST_BAR_SECONDS + index * BAR_SPACING_SECONDS,
    open: 1.0852,
    high: 1.0858,
    low: 1.0846,
    close: 1.0855,
    volume: 120,
  }));
}

class InertResizeObserver {
  observe() {}

  unobserve() {}

  disconnect() {}
}

/** How jsdom leaves `scrollIntoView` on the prototype: it has none, and the time list calls it as it opens. */
const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');

/** Puts `scrollIntoView` back on the prototype as the suite found it, which jsdom has none of to restore. */
function restoreScrollIntoView(): void {
  if (originalScrollIntoView === undefined) {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    return;
  }
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView);
}

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('ResizeObserver', InertResizeObserver);
  world.state.symbol = 'EURUSD';
  world.state.timeframe = 'M5';
  world.state.zone = 'exchange';
  world.state.bars = barsFixture();
  world.state.shownRange = { fromSeconds: FIRST_BAR_SECONDS, toSeconds: LAST_BAR_SECONDS };
  world.state.showRange.mockClear();
  world.state.goToMoment.mockClear();
  world.state.requestInterval.mockClear();
});

afterEach(() => {
  cleanup();
  restoreScrollIntoView();
  vi.unstubAllGlobals();
});

/** One input of the "Go to" dialog, found by the label written above it. */
function input(label: string): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>(label);
}

/** Clicks the "Go to" dialog's tab labelled `label`, which shows the fields that tab carries. */
function selectTab(label: string): void {
  fireEvent.click(screen.getByRole('tab', { name: label }));
}

/** Opens the "Go to" dialog from the footer's calendar button. */
function openGoToDialog(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Go to date' }));
}

/** Sends the dialog through its own form, as its Go to button does. */
function submitDialog(): void {
  const form = screen.getByRole('dialog').querySelector('form');
  if (form === null) {
    throw new Error('the Go to dialog rendered without a form');
  }
  fireEvent.submit(form);
}

test('the footer bar offers every quick range under its group and the calendar beside them', () => {
  render(<ChartDateRangeBar />);

  const group = screen.getByRole('group', { name: 'Date range' });
  const goToButton = screen.getByRole('button', { name: 'Go to date' });

  expect(Array.from(group.querySelectorAll('button'), (button) => button.textContent)).toEqual(PRESET_LABELS);
  expect(goToButton.getAttribute('title')).toBe('Go to date or custom range');
});

test('pressing 1M asks the bridge for the M30 timeframe and marks the preset pressed', () => {
  render(<ChartDateRangeBar />);

  fireEvent.click(screen.getByRole('button', { name: '1M' }));

  expect(world.state.requestInterval).toHaveBeenCalledWith('M30');
  expect(screen.getByRole('button', { name: '1M' }).getAttribute('aria-pressed')).toBe('true');
  // The range waits for the frames of the timeframe it asked for.
  expect(world.state.showRange).not.toHaveBeenCalled();
});

test('a preset whose timeframe is on the chart already frames its range at once', () => {
  render(<ChartDateRangeBar />);

  fireEvent.click(screen.getByRole('button', { name: '5D' }));

  expect(world.state.requestInterval).not.toHaveBeenCalled();
  expect(world.state.showRange).toHaveBeenCalledWith(computePresetRange('5D', LAST_BAR_SECONDS));
});

test('the Go to dialog opens on the Date tab, the first of its tabs, in the exchange wall clock', () => {
  render(<ChartDateRangeBar />);

  openGoToDialog();

  expect(Array.from(screen.getAllByRole('tab'), (tab) => tab.textContent)).toEqual(TAB_LABELS);
  expect(screen.getByRole('tab', { name: DATE_TAB }).getAttribute('aria-selected')).toBe('true');
  expect(input('Target date').value).toBe('2026-01-02');
  expect(input('Target time').value).toBe('12:10');
  expect(screen.getByText('Times in Exchange (UTC+3)')).toBeTruthy();
});

test('the Custom range tab opens on the range the chart shows, in the exchange wall clock', () => {
  render(<ChartDateRangeBar />);
  openGoToDialog();

  selectTab(CUSTOM_RANGE_TAB);

  expect(screen.getByRole('tab', { name: CUSTOM_RANGE_TAB }).getAttribute('aria-selected')).toBe('true');
  expect(input('From date').value).toBe('2026-01-02');
  expect(input('From time').value).toBe('12:00');
  expect(input('To date').value).toBe('2026-01-02');
  expect(input('To time').value).toBe('12:10');
});

test('a range whose end precedes its start says so and leaves the dialog open', () => {
  render(<ChartDateRangeBar />);
  openGoToDialog();
  selectTab(CUSTOM_RANGE_TAB);

  fireEvent.change(input('From date'), { target: { value: '2026-01-03' } });
  submitDialog();

  expect(screen.getByRole('alert').textContent).toBe('End date must be on or after start date.');
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(world.state.showRange).not.toHaveBeenCalled();
});

test('a custom range is framed as it is and leaves the timeframe alone', () => {
  render(<ChartDateRangeBar />);
  openGoToDialog();
  selectTab(CUSTOM_RANGE_TAB);

  fireEvent.change(input('From date'), { target: { value: '2026-01-02' } });
  submitDialog();

  expect(world.state.showRange).toHaveBeenCalledWith({
    fromSeconds: FIRST_BAR_SECONDS,
    toSeconds: LAST_BAR_SECONDS,
  });
  expect(world.state.requestInterval).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('the Date tab jumps to the target day at the time its field names', () => {
  render(<ChartDateRangeBar />);
  openGoToDialog();

  fireEvent.change(input('Target date'), { target: { value: '2026-01-05' } });
  submitDialog();

  expect(world.state.goToMoment).toHaveBeenCalledWith(Date.UTC(2026, 0, 5, 12, 10) / 1000);
  expect(world.state.showRange).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('the From fields take their values from the calendar and the half-hour list', () => {
  render(<ChartDateRangeBar />);
  openGoToDialog();
  selectTab(CUSTOM_RANGE_TAB);

  fireEvent.click(screen.getByRole('button', { name: 'Choose from date' }));
  const calendar = screen.getByRole('dialog', { name: CALENDAR_LABEL });
  fireEvent.click(within(calendar).getByRole('button', { name: PICKED_DAY }));

  expect(input('From date').value).toBe(PICKED_DAY);

  fireEvent.click(screen.getByRole('button', { name: 'Choose from time' }));
  const timeList = screen.getByRole('listbox', { name: 'Choose from time' });
  fireEvent.click(within(timeList).getByRole('option', { name: PICKED_TIME }));

  expect(input('From time').value).toBe(PICKED_TIME);
});
