// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import type { PartialCloseMenuRequest } from '../src/features/chart/engine/trading/partialCloseChipPort';
import { setOneClickTrading } from '../src/features/execution/oneClickTrading';
import type { OpenPosition, PortfolioSnapshot } from '../src/shared/bridge/types';
import { closePositionCall } from './helpers/executionFixtures';
import { renderPartialCloseHost, stubScrollIntoView, type PartialCloseRig } from './helpers/partialCloseHost';
import { reducedMotionMatchMedia, restoreWindowMatchMedia, setWindowMatchMedia } from './helpers/reducedMotionWindow';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { accountOf, portfolioOf, positionOf } from './helpers/tradingData';

/** The chart's symbol: the position the chip hangs its menu off trades it. */
const CHART_SYMBOL = 'EURUSD';
/** The position the chip opens the panel for. */
const POSITION_ID = '1001';
/** That position's broker ticket, which only a position without an id is matched by. */
const POSITION_TICKET = '555001';
/** A second position, so the chip can ask for another while a custom-volume form is on screen. */
const NEIGHBOUR_ID = '2002';
/** Where the chip hangs its panel: the panel's top-left corner sits 4px below the anchor. */
const ANCHOR: PartialCloseMenuRequest = { positionId: POSITION_ID, x: 96, y: 24 };

/** The account every close is addressed to. */
const ACCOUNT = accountOf({
  accountLogin: '77700011',
  brokerServer: 'Broker-Live',
  currency: 'EUR',
  balance: '25000.00',
  equity: '24950.00',
  margin: '400.00',
  freeMargin: '24550.00',
  marginLevel: '6237.50',
  leverage: 30,
  currencyDigits: undefined,
});

/** One open EURUSD buy of one lot, splittable at the 0.01 lot minimum and step. */
const POSITION_BASE: OpenPosition = positionOf({ magic: '17', priceCurrent: '1.08620' });

/** The preset menu of a one-lot position: every percentage rounds to a valid part. */
const ONE_LOT_MENU_ITEMS = ['Close 25%0.25 units', 'Close 50%0.5 units', 'Close 75%0.75 units', 'Custom volume…'];

/** The preset menu of a position of exactly two minimum lots: a quarter is below the minimum. */
const TWO_MINIMUM_LOT_MENU_ITEMS = ['Close 50%0.01 units', 'Close 75%0.01 units', 'Custom volume…'];

/** The one position of the second fixture, on the chart's symbol at twice the volume. */
const NEIGHBOUR_POSITION = openPosition({ positionId: NEIGHBOUR_ID, ticket: '555002', volume: '2' });

/** One open position: the base fixture with the fields a case cares about overridden. */
function openPosition(overrides: Partial<OpenPosition> = {}): OpenPosition {
  return { ...POSITION_BASE, ...overrides };
}

/** The portfolio snapshot the bridge publishes for the given positions. */
function publishedPortfolio(positions: readonly OpenPosition[]): PortfolioSnapshot {
  return portfolioOf({
    accountLogin: ACCOUNT.accountLogin,
    brokerServer: ACCOUNT.brokerServer,
    capturedAtMs: 1_700_000_123_456,
    positions: [...positions],
  });
}

/** The simulated host each case runs against: a close is the only command the panel may send. */
let host: TauriHost;
const originalMatchMedia: typeof window.matchMedia | undefined = window.matchMedia;

beforeEach(() => {
  host = createTauriHost({ close_position: () => undefined });
  setOneClickTrading(false);
  setWindowMatchMedia(reducedMotionMatchMedia);
  stubScrollIntoView();
});

afterEach(() => {
  cleanup();
  setOneClickTrading(false);
  restoreWindowMatchMedia(originalMatchMedia);
  host.restore();
});

interface ChartSetup {
  /** The chart's symbol; `null` leaves the snapshot without one. */
  readonly symbol?: string | null;
  /** Whether the bridge negotiated the partial-close capability; on unless a case says otherwise. */
  readonly partialClose?: boolean;
}

/** Connects the chart with an account and, when given, a portfolio of positions. */
function connectChart(
  session: BridgeSession,
  positions: readonly OpenPosition[] | undefined,
  setup: ChartSetup = {},
): void {
  session.setStatus({ state: 'connected', partialClose: setup.partialClose ?? true });
  const symbol = setup.symbol === null ? undefined : (setup.symbol ?? CHART_SYMBOL);
  session.setSnapshot({ complete: true, candles: [], symbol, timeframe: 'M5' });
  session.setAccount(ACCOUNT);
  if (positions !== undefined) {
    session.setPortfolio(publishedPortfolio(positions));
  }
}

/** Renders the host over a connected chart and asks the chip for the menu it names. */
function chartAskingForMenu(
  positions: readonly OpenPosition[],
  request: PartialCloseMenuRequest = ANCHOR,
  setup: ChartSetup = {},
): PartialCloseRig {
  const rig = renderPartialCloseHost();
  act(() => {
    connectChart(rig.session, positions, setup);
    rig.port()?.openMenu(request);
  });
  return rig;
}

/** Renders the host over the given positions with their custom-volume form on screen. */
function chartWithCustomVolume(positions: readonly OpenPosition[] = [openPosition()]): PartialCloseRig {
  const rig = chartAskingForMenu(positions);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Custom volume…' }));
  return rig;
}

/** The menu items of the open preset menu, in the order they render. */
function menuItemTexts(): string[] {
  return screen.getAllByRole('menuitem').map((item) => item.textContent ?? '');
}

interface ClosedWindowCase {
  /** What the case takes out of the panel's window, as a sentence. */
  readonly name: string;
  /** The portfolio the bridge publishes; none leaves the chart with no portfolio read at all. */
  readonly positions?: readonly OpenPosition[];
  /** The chart readings the case changes. */
  readonly setup?: ChartSetup;
  /** The position the chip asks for; the anchor's unless a case says otherwise. */
  readonly request?: PartialCloseMenuRequest;
}

/** The ways the position-and-limits window is incomplete, so no panel may open. */
const CLOSED_WINDOWS: readonly ClosedWindowCase[] = [
  { name: 'no portfolio has arrived' },
  { name: 'the portfolio lists another position only', positions: [NEIGHBOUR_POSITION] },
  {
    name: 'the request names the ticket of a position that carries an id',
    positions: [openPosition()],
    request: { positionId: POSITION_TICKET, x: 4, y: 8 },
  },
  { name: 'the position trades another symbol', positions: [openPosition({ symbol: 'GBPUSD' })] },
  { name: 'the chart has no symbol yet', positions: [openPosition()], setup: { symbol: null } },
  { name: 'the position is one minimum lot, below two lots', positions: [openPosition({ volume: '0.01' })] },
  { name: 'the position reports no minimum lot', positions: [openPosition({ volumeMin: undefined })] },
  { name: 'the position reports a zero minimum lot', positions: [openPosition({ volumeMin: '0.00' })] },
  { name: 'the position reports no lot step', positions: [openPosition({ volumeStep: undefined })] },
  {
    name: 'the volume is not a multiple of the lot step',
    positions: [openPosition({ volume: '0.03', volumeStep: '0.02' })],
  },
  { name: 'the bridge never negotiated partial close', positions: [openPosition()], setup: { partialClose: false } },
];

for (const closed of CLOSED_WINDOWS) {
  test(`no panel opens and no full close is blocked while ${closed.name}`, () => {
    const rig = renderPartialCloseHost();

    act(() => {
      connectChart(rig.session, closed.positions, closed.setup);
      rig.port()?.openMenu(closed.request ?? ANCHOR);
    });

    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('form')).toBeNull();
    expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(false);
    expect(rig.port()?.isFullCloseBlocked('')).toBe(false);
  });
}

test('a stage asked for before the portfolio arrives is dropped, so no panel appears once it does', () => {
  const rig = renderPartialCloseHost();
  act(() => {
    connectChart(rig.session, undefined);
    rig.port()?.openMenu(ANCHOR);
  });
  expect(screen.queryByRole('menu')).toBeNull();

  act(() => {
    rig.session.setPortfolio(publishedPortfolio([openPosition()]));
  });

  expect(screen.queryByRole('menu')).toBeNull();
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(false);
});

test('a position at exactly twice the minimum lot opens the panel with only its valid presets', () => {
  const rig = chartAskingForMenu([openPosition({ volume: '0.02' })]);

  const panel = screen.getByRole('menu', { name: 'Close part of position' }).parentElement;
  expect(panel?.className).toBe('chart-anchored-panel');
  expect(panel?.style.left).toBe('96px');
  expect(panel?.style.top).toBe('28px');
  expect(menuItemTexts()).toEqual(TWO_MINIMUM_LOT_MENU_ITEMS);
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(false);
});

test('the custom-volume form of a twice-minimum position closes exactly the part it shows', async () => {
  const rig = chartAskingForMenu([openPosition({ volume: '0.02' })]);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Custom volume…' }));

  const form = screen.getByRole('form', { name: 'Close part of EURUSD BUY' });
  expect(form.parentElement?.style.left).toBe('96px');
  expect(form.parentElement?.style.top).toBe('28px');
  expect(screen.getByText('of 0.02 units')).toBeDefined();
  expect(screen.getByRole('textbox', { name: 'Volume to close' })).toHaveProperty('value', '0.01');
  expect(screen.getByRole('button', { name: '25%' })).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: '50%' })).toHaveProperty('disabled', false);
  expect(screen.getByRole('button', { name: 'All' })).toHaveProperty('disabled', false);
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(true);

  fireEvent.submit(form);
  await act(async () => undefined);

  expect(screen.queryByRole('form')).toBeNull();
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(false);
  expect(host.calls).toEqual([closePositionCall(ACCOUNT, POSITION_ID, '0.01')]);
});

test('a position with no id of its own is matched by its ticket and lists its presets', () => {
  chartAskingForMenu([openPosition({ positionId: '', ticket: '9001' })], { positionId: '9001', x: 12, y: 8 });

  expect(screen.getByRole('menu', { name: 'Close part of position' })).toBeDefined();
  expect(menuItemTexts()).toEqual(ONE_LOT_MENU_ITEMS);
});

test('the chip port is registered again once the custom-volume form pins its position', () => {
  const rig = renderPartialCloseHost();
  act(() => {
    connectChart(rig.session, [openPosition(), NEIGHBOUR_POSITION]);
  });
  const idlePort = rig.port();
  expect(idlePort?.isFullCloseBlocked(POSITION_ID)).toBe(false);

  act(() => {
    idlePort?.openMenu(ANCHOR);
  });
  expect(rig.port()).toBe(idlePort);
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(false);

  fireEvent.click(screen.getByRole('menuitem', { name: 'Custom volume…' }));

  expect(rig.port()).not.toBe(idlePort);
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(true);
  expect(rig.port()?.isFullCloseBlocked(NEIGHBOUR_ID)).toBe(false);
});

test('the chip asking for another position leaves the open custom-volume form where it is', () => {
  const rig = renderPartialCloseHost();
  act(() => {
    connectChart(rig.session, [openPosition(), NEIGHBOUR_POSITION]);
    rig.port()?.openMenu(ANCHOR);
  });
  fireEvent.click(screen.getByRole('menuitem', { name: 'Custom volume…' }));

  act(() => {
    rig.port()?.openMenu({ positionId: NEIGHBOUR_ID, x: 20, y: 30 });
  });

  expect(screen.getByRole('form', { name: 'Close part of EURUSD BUY' })).toBeDefined();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Volume to close' })).toHaveProperty('value', '0.5');
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(true);
  expect(rig.port()?.isFullCloseBlocked(NEIGHBOUR_ID)).toBe(false);
});

test('a portfolio refresh that still lists the position leaves the form and its volume', () => {
  const rig = chartWithCustomVolume();
  expect(screen.getByRole('textbox', { name: 'Volume to close' })).toHaveProperty('value', '0.5');

  act(() => {
    rig.session.setPortfolio(publishedPortfolio([openPosition({ volume: '3' })]));
  });

  expect(screen.getByRole('form', { name: 'Close part of EURUSD BUY' })).toBeDefined();
  expect(screen.getByRole('textbox', { name: 'Volume to close' })).toHaveProperty('value', '0.5');
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(true);
});

test('a custom-volume form the window closed does not come back when the window reopens', () => {
  const rig = chartWithCustomVolume();

  act(() => {
    rig.session.setPortfolio(publishedPortfolio([]));
  });
  expect(screen.queryByRole('form')).toBeNull();

  act(() => {
    rig.session.setPortfolio(publishedPortfolio([openPosition()]));
  });

  expect(screen.queryByRole('form')).toBeNull();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(false);
});

test('a preset menu the chart left behind does not reopen when the symbol returns', () => {
  const rig = chartAskingForMenu([openPosition()]);
  expect(screen.getByRole('menu', { name: 'Close part of position' })).toBeDefined();

  act(() => {
    rig.session.setSnapshot({ complete: true, candles: [], symbol: 'GBPUSD', timeframe: 'M5' });
  });
  expect(screen.queryByRole('menu')).toBeNull();

  act(() => {
    rig.session.setSnapshot({ complete: true, candles: [], symbol: CHART_SYMBOL, timeframe: 'M5' });
  });

  expect(screen.queryByRole('menu')).toBeNull();
});

test('a preset asks before closing while one-click trading is off and sends that part on confirm', async () => {
  const rig = chartAskingForMenu([openPosition()]);

  fireEvent.click(screen.getByRole('menuitem', { name: /Close 50%/ }));

  expect(screen.queryByRole('menu')).toBeNull();
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(false);
  expect(host.calls).toEqual([]);
  expect(screen.getByRole('dialog')).toBeDefined();
  expect(screen.getByRole('heading', { name: 'Close part of position' })).toBeDefined();
  expect(screen.getByText('EURUSD BUY, 0.5 units')).toBeDefined();
  expect(screen.getByText('Enable one-click trading in Trading settings to skip this confirmation.')).toBeDefined();
  expect(screen.getByRole('button', { name: 'Close 0.5 units' })).toBeDefined();

  fireEvent.click(screen.getByRole('button', { name: 'Close 0.5 units' }));
  await act(async () => undefined);

  // The preset rounds the 50% part to the lot step, so the dialog and the command carry `0.5`.
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(host.calls).toEqual([closePositionCall(ACCOUNT, POSITION_ID, '0.5')]);
});

test('the custom-volume form titles a sell position with its own symbol and side', () => {
  chartWithCustomVolume([openPosition({ side: 'sell' })]);

  expect(screen.getByRole('form', { name: 'Close part of EURUSD SELL' })).toBeDefined();
});
