// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { BridgeSession } from '../src/features/bridge/bridgeSession';
import type { PartialCloseMenuRequest } from '../src/features/chart/engine/trading/partialCloseChipPort';
import { useExecutionPortfolio } from '../src/features/execution/ExecutionProvider';
import { setOneClickTrading } from '../src/features/execution/oneClickTrading';
import type { OpenPosition } from '../src/shared/bridge/types';
import { closePositionCall, executionAccountOf, portfolioOnExecutionAccount } from './helpers/executionFixtures';
import { renderPartialCloseHost, stubScrollIntoView, type PartialCloseRig } from './helpers/partialCloseHost';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import { positionOf } from './helpers/tradingData';

/** The chart's symbol: the position the chip hangs its menu off trades it. */
const CHART_SYMBOL = 'EURUSD';
/** The position the chip opens the panel for; its ticket differs, so either key can be matched. */
const POSITION_ID = '1001';
const POSITION_TICKET = '555001';
/** A second position, on the chart's symbol but with twice the volume. */
const NEIGHBOUR_ID = '2002';
/** Where the chip hangs its menu: the panel's top-left corner sits 4px below the anchor. */
const POSITION_REQUEST: PartialCloseMenuRequest = { positionId: POSITION_ID, x: 120, y: 40 };

/** The account every close is addressed to. */
const ACCOUNT = executionAccountOf();

/** One open position: a buy of the given volume, splittable at the 0.01 lot minimum and step. */
function openPosition(positionId: string, ticket: string, symbol: string, volume: string): OpenPosition {
  return positionOf({ positionId, ticket, symbol, volume });
}

const EURUSD_POSITION = openPosition(POSITION_ID, POSITION_TICKET, CHART_SYMBOL, '1');
const NEIGHBOUR_POSITION = openPosition(NEIGHBOUR_ID, '555002', CHART_SYMBOL, '1');
const TWO_LOT_POSITION = openPosition(NEIGHBOUR_ID, '555002', CHART_SYMBOL, '2');
const GBPUSD_POSITION = openPosition(NEIGHBOUR_ID, '555002', 'GBPUSD', '2');

/** The simulated host each case runs against: a close is the only command the panel may send. */
let host: TauriHost;

beforeEach(() => {
  host = createTauriHost({ close_position: () => undefined });
  setOneClickTrading(false);
  stubScrollIntoView();
});

afterEach(() => {
  cleanup();
  setOneClickTrading(false);
  host.restore();
});

/** Spells out the execution store's last close outcome, so a case can see which surface it belongs to. */
function CloseOutcomeProbe() {
  const { closeCancelStatus } = useExecutionPortfolio();
  const outcome = `${closeCancelStatus?.kind ?? 'none'}/${closeCancelStatus?.source ?? 'none'}`;
  return <p>{`Close outcome ${outcome}`}</p>;
}

/** Mounts the chart's partial-close host beside a probe that reads the store's last close outcome. */
function renderPartialClose(): PartialCloseRig {
  return renderPartialCloseHost(<CloseOutcomeProbe />);
}

/** Connects the chart on `symbol` with the partial-close capability, the account and the given positions. */
function connectChart(session: BridgeSession, positions: readonly OpenPosition[], symbol?: string): void {
  session.setStatus({ state: 'connected', partialClose: true });
  session.setSnapshot({ complete: true, candles: [], symbol, timeframe: 'M5' });
  session.setAccount(ACCOUNT);
  session.setPortfolio(portfolioOnExecutionAccount(positions));
}

/** Renders the chart connected with the given positions and symbol. */
function chartShowing(positions: readonly OpenPosition[], symbol?: string): PartialCloseRig {
  const rig = renderPartialClose();
  act(() => {
    connectChart(rig.session, positions, symbol);
  });
  return rig;
}

/** The connected chart holding the one EURUSD position the panel opens for. */
function chartWithPosition(): PartialCloseRig {
  return chartShowing([EURUSD_POSITION], CHART_SYMBOL);
}

/** Asks the host for the preset menu the way the painted ▾ chip does. */
function askForMenu(rig: PartialCloseRig, request: PartialCloseMenuRequest = POSITION_REQUEST): void {
  act(() => {
    rig.port()?.openMenu(request);
  });
}

/** Takes the open preset menu to its custom-volume form. */
function chooseCustomVolume(): void {
  fireEvent.click(screen.getByRole('menuitem', { name: 'Custom volume…' }));
}

/** The custom-volume form of the EURUSD buy position, titled the way the popover titles it. */
function customVolumeForm(): HTMLElement {
  return screen.getByRole('form', { name: 'Close part of EURUSD BUY' });
}

/** The chart with the custom-volume form of its only position on screen. */
function chartWithCustomVolumeForm(): PartialCloseRig {
  const rig = chartWithPosition();
  askForMenu(rig);
  chooseCustomVolume();
  return rig;
}

/** Sends the custom-volume form's Close button and lets the command's reply settle. */
async function submitCustomVolume(): Promise<void> {
  fireEvent.submit(customVolumeForm());
  await act(async () => undefined);
}

/** The one close command the host received: the account, the position and the volume the panel passed. */
function expectCloseSent(volume: string | null): void {
  expect(host.calls).toEqual([closePositionCall(ACCOUNT, POSITION_ID, volume)]);
}

/** The custom-volume form is gone and the chip port no longer holds its position back. */
function expectFormDropped(rig: PartialCloseRig): void {
  expect(screen.queryByRole('form')).toBeNull();
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(false);
}

test('an idle chart registers the chip port, shows no panel and clears the port on unmount', () => {
  const rig = renderPartialClose();

  expect(rig.port()).toBeDefined();
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(false);
  expect(rig.port()?.isFullCloseBlocked('')).toBe(false);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryByRole('form')).toBeNull();

  rig.unmount();

  expect(rig.port()).toBeUndefined();
});

test('the chip port hangs the preset menu at the anchor the request names', () => {
  const rig = chartWithPosition();

  askForMenu(rig);

  const menu = screen.getByRole('menu', { name: 'Close part of position' });
  const panel = menu.parentElement;
  expect(panel?.className).toBe('chart-anchored-panel');
  expect(panel?.style.left).toBe('120px');
  expect(panel?.style.top).toBe('44px');
  expect(screen.getByText('0.25 units')).toBeDefined();
  expect(screen.getByText('0.5 units')).toBeDefined();
  expect(screen.getByText('0.75 units')).toBeDefined();
  expect(screen.queryByRole('form')).toBeNull();
});

test('the panel closes the position the request names, not the portfolio rows before it', () => {
  const rig = chartShowing([GBPUSD_POSITION, EURUSD_POSITION], CHART_SYMBOL);

  askForMenu(rig);

  expect(screen.getByText('0.25 units')).toBeDefined();
  expect(screen.queryByText('1.5 units')).toBeNull();
});

test('a position that carries no id of its own is matched by its ticket', () => {
  const rig = chartShowing([openPosition('', '9001', CHART_SYMBOL, '1')], CHART_SYMBOL);

  askForMenu(rig, { positionId: '9001', x: 10, y: 20 });

  expect(screen.getByRole('menu', { name: 'Close part of position' })).toBeDefined();
  expect(screen.getByText('0.25 units')).toBeDefined();
});

test('Custom volume… swaps the presets for the custom-volume form of the same position', () => {
  const rig = chartWithPosition();
  askForMenu(rig);

  chooseCustomVolume();

  expect(customVolumeForm().className).toBe('partial-popover');
  expect(screen.getByText('Close part of EURUSD BUY')).toBeDefined();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(true);
  expect(rig.port()?.isFullCloseBlocked(NEIGHBOUR_ID)).toBe(false);
});

test('the chip reopening the menu leaves an open custom-volume form untouched', () => {
  const rig = chartWithCustomVolumeForm();

  askForMenu(rig, { positionId: POSITION_ID, x: 300, y: 90 });

  expect(screen.getByText('Close part of EURUSD BUY')).toBeDefined();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(true);
});

test('a second openMenu shows the position it names instead of the one before', () => {
  const rig = chartShowing([EURUSD_POSITION, TWO_LOT_POSITION], CHART_SYMBOL);
  askForMenu(rig);
  expect(screen.getByText('0.25 units')).toBeDefined();

  askForMenu(rig, { positionId: NEIGHBOUR_ID, x: 20, y: 30 });

  expect(screen.getByText('1.5 units')).toBeDefined();
  expect(screen.queryByText('0.75 units')).toBeNull();
});

test('the chip port dismiss drops the open panel', () => {
  const rig = chartWithPosition();
  askForMenu(rig);

  act(() => {
    rig.port()?.dismiss();
  });

  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryByRole('form')).toBeNull();
});

test('Escape and a press outside the panel both dismiss the preset menu', () => {
  const rig = chartWithPosition();

  askForMenu(rig);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();

  askForMenu(rig);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('menu')).toBeNull();
});

/** The two buttons of the custom-volume form that only dismiss it. */
const FORM_DISMISSALS: readonly { readonly name: string; readonly label: string }[] = [
  { name: 'Cancel', label: 'Cancel' },
  { name: 'the ✕', label: 'Dismiss partial close' },
];

for (const dismissal of FORM_DISMISSALS) {
  test(`${dismissal.name} in the custom-volume form drops the panel`, () => {
    const rig = chartWithCustomVolumeForm();

    fireEvent.click(screen.getByRole('button', { name: dismissal.label }));

    expectFormDropped(rig);
  });
}

test('a preset closes the part it names and clears the panel', async () => {
  setOneClickTrading(true);
  const rig = chartWithPosition();
  askForMenu(rig);

  fireEvent.click(screen.getByRole('menuitem', { name: /Close 50%/ }));
  await act(async () => undefined);

  expect(screen.queryByRole('menu')).toBeNull();
  expectCloseSent('0.5');
});

test('the custom-volume form closes the volume it shows and clears the panel', async () => {
  chartWithCustomVolumeForm();
  expect(screen.getByRole('textbox', { name: 'Volume to close' })).toHaveProperty('value', '0.5');

  await submitCustomVolume();

  expect(screen.queryByRole('form')).toBeNull();
  expectCloseSent('0.5');
});

test('the custom-volume form at All sends a whole-position close', async () => {
  chartWithCustomVolumeForm();

  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  await submitCustomVolume();

  expect(screen.queryByRole('form')).toBeNull();
  expectCloseSent(null);
});

test('a custom-volume close with no account reports its outcome against the portfolio', async () => {
  const rig = chartWithCustomVolumeForm();
  act(() => {
    rig.session.setAccount(undefined);
  });

  await submitCustomVolume();

  expect(screen.getByText('Close outcome error/portfolio')).toBeDefined();
  expect(host.calls).toEqual([]);
});

/** The ways the position's window closes while its custom-volume form is on screen. */
const WINDOW_GONE_CASES: readonly { readonly name: string; close(rig: PartialCloseRig): void }[] = [
  {
    name: 'the position leaves the portfolio',
    close: (rig) => rig.session.setPortfolio(portfolioOnExecutionAccount([])),
  },
  {
    name: 'the portfolio is cleared',
    close: (rig) => rig.session.setPortfolio(undefined),
  },
  {
    name: 'the chart switches to another symbol',
    close: (rig) => rig.session.setSnapshot({ complete: true, candles: [], symbol: 'GBPUSD', timeframe: 'M5' }),
  },
  {
    name: 'the bridge drops the partial-close capability',
    close: (rig) => rig.session.setStatus({ state: 'connected', partialClose: false }),
  },
  {
    name: 'the position shrinks below two minimum lots',
    close: (rig) =>
      rig.session.setPortfolio(
        portfolioOnExecutionAccount([openPosition(POSITION_ID, POSITION_TICKET, CHART_SYMBOL, '0.01')]),
      ),
  },
];

for (const gone of WINDOW_GONE_CASES) {
  test(`the open custom-volume form is dropped once ${gone.name}`, () => {
    const rig = chartWithCustomVolumeForm();
    expect(rig.port()?.isFullCloseBlocked(POSITION_ID)).toBe(true);

    act(() => {
      gone.close(rig);
    });

    expectFormDropped(rig);
  });
}

/** The ways the chart has no position to open the panel for. */
const UNOPENABLE_CASES: readonly { readonly name: string; arrange(rig: PartialCloseRig): void }[] = [
  { name: 'the chart has read no portfolio', arrange: () => undefined },
  {
    name: 'the portfolio lists another position only',
    arrange: (rig) => connectChart(rig.session, [NEIGHBOUR_POSITION], CHART_SYMBOL),
  },
  {
    name: 'the chart is on another symbol',
    arrange: (rig) => connectChart(rig.session, [EURUSD_POSITION], 'GBPUSD'),
  },
  {
    name: 'the chart has no symbol yet',
    arrange: (rig) => connectChart(rig.session, [EURUSD_POSITION], undefined),
  },
  {
    name: 'the position cannot be split',
    arrange: (rig) =>
      connectChart(rig.session, [openPosition(POSITION_ID, POSITION_TICKET, CHART_SYMBOL, '0.01')], CHART_SYMBOL),
  },
  {
    name: 'the bridge never negotiated the capability',
    arrange: (rig) => {
      rig.session.setSnapshot({ complete: true, candles: [], symbol: CHART_SYMBOL, timeframe: 'M5' });
      rig.session.setPortfolio(portfolioOnExecutionAccount([EURUSD_POSITION]));
    },
  },
];

for (const unopenable of UNOPENABLE_CASES) {
  test(`no panel opens and no full close is blocked while ${unopenable.name}`, () => {
    const rig = renderPartialClose();
    act(() => {
      unopenable.arrange(rig);
    });

    askForMenu(rig);

    expect(screen.queryByRole('menu')).toBeNull();
    expectFormDropped(rig);
  });
}
