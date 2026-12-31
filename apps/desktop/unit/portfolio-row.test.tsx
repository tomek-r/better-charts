// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { PortfolioAccount } from '../src/features/portfolio/accountAmount';
import { PortfolioRow } from '../src/features/portfolio/PortfolioRow';
import type { OpenPosition } from '../src/shared/bridge/types';

/** The chart symbol the row's header button opens and its Reverse compares against. */
const SYMBOL = 'EURUSD';
/** A chart showing another symbol, on which this row may never reverse. */
const OTHER_SYMBOL = 'GBPUSD';

/** An open position whose partial close splits into whole 0.1 lot steps. */
const POSITION: OpenPosition = {
  ticket: '9001',
  positionId: '9001',
  symbol: SYMBOL,
  timeMs: 1_700_000_000_000,
  magic: '0',
  side: 'buy',
  volume: '1.2',
  priceOpen: '1.0850',
  priceCurrent: '1.0865',
  profit: '12.50',
  swap: '0.25',
  stopLoss: '1.0800',
  takeProfit: '1.0900',
  volumeMin: '0.1',
  volumeStep: '0.1',
};

/** The connected account whose currency and precision every money figure of the row uses. */
const ACCOUNT: NonNullable<PortfolioAccount> = {
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currency: 'USD',
  currencyDigits: 2,
};

/** `partialCloseTitle(POSITION)`: the volume form's heading and its accessible name. */
const POPOVER_TITLE = `Close part of ${SYMBOL} BUY`;
const FINISH_PARTIAL_FIRST = 'Finish or cancel the partial close first';
const CARET_LABEL = 'Close part of position';
const DISMISS_LABEL = 'Dismiss partial close';
const VOLUME_FIELD_LABEL = 'Volume to close';

type RowProps = ComponentProps<typeof PortfolioRow>;

// jsdom has no layout engine, so the custom volume form's scrollIntoView has nothing to call.
Object.defineProperty(Element.prototype, 'scrollIntoView', {
  configurable: true,
  value: vi.fn(),
  writable: true,
});

/** Mounts one row with its four command callbacks spied; `overrides` replaces any prop under test. */
function renderRow(overrides: Partial<RowProps> = {}) {
  const handlers = {
    onOpenSymbol: vi.fn(async () => {}),
    onClose: vi.fn(async () => {}),
    onConfirmClose: vi.fn(() => {}),
    onReverse: vi.fn(() => {}),
  };
  const props: RowProps = {
    position: POSITION,
    account: ACCOUNT,
    activeSymbol: SYMBOL,
    partialCloseAvailable: true,
    closing: false,
    commandInFlight: false,
    ...handlers,
    ...overrides,
  };
  const view = render(<PortfolioRow {...props} />);
  return { container: view.container, unmount: view.unmount, handlers };
}

/** The row action button carrying `className`, the one class of the row that names each action. */
function rowButton(className: string): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(`.${className}`);
  if (!button) {
    throw new Error(`the row has no .${className} button`);
  }
  return button;
}

function closeButton(): HTMLButtonElement {
  return rowButton('portfolio-action');
}

function caretButton(): HTMLButtonElement {
  return rowButton('partial-caret');
}

function reverseButton(): HTMLButtonElement {
  return rowButton('portfolio-reverse');
}

/** Close, its partial-close caret and Reverse all refuse to run. */
function expectActionsLocked(): void {
  expect(closeButton().disabled).toBe(true);
  expect(caretButton().disabled).toBe(true);
  expect(reverseButton().disabled).toBe(true);
}

function openButton(): HTMLElement {
  return screen.getByRole('button', { name: `Open ${SYMBOL} chart` });
}

interface Figure {
  readonly label: string;
  readonly value: string;
}

/** Every term of the figures list with the value that follows it, top to bottom. */
function figures(container: HTMLElement): Figure[] {
  return Array.from(container.querySelectorAll('.portfolio-figures dt')).map((term) => ({
    label: term.textContent ?? '',
    value: term.nextElementSibling?.textContent ?? '',
  }));
}

/** The custom volume form the row renders under its actions. */
function popover(): HTMLElement {
  const form = screen.getByRole('button', { name: DISMISS_LABEL }).closest('form');
  if (!form) {
    throw new Error('the custom volume form is not open');
  }
  return form;
}

function volumeInput(): HTMLInputElement {
  const input = within(popover()).getByRole('textbox', { name: VOLUME_FIELD_LABEL });
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('the volume field is not an input');
  }
  return input;
}

/** Opens the partial-close menu from the caret and picks its custom volume entry. */
function openCustomVolumeForm(): void {
  fireEvent.click(caretButton());
  fireEvent.click(screen.getByRole('menuitem', { name: /^Custom volume/ }));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

interface DirectionCase {
  readonly name: string;
  readonly side: string;
  readonly direction: string;
}

const DIRECTION_CASES: readonly DirectionCase[] = [
  { name: 'a bought position', side: 'buy', direction: 'long' },
  { name: 'a sold position', side: 'sell', direction: 'short' },
  { name: 'a position of an unknown side', side: 'balance', direction: 'balance' },
];

for (const directionCase of DIRECTION_CASES) {
  test(`${directionCase.name} reads ${directionCase.direction} on its own side class`, () => {
    renderRow({ position: { ...POSITION, side: directionCase.side } });

    expect(openButton().getAttribute('aria-label')).toBe(`Open ${SYMBOL} chart`);
    expect(openButton().getAttribute('class')).toBe('portfolio-open');
    expect(screen.getByText(SYMBOL).tagName).toBe('STRONG');
    const direction = screen.getByText(directionCase.direction);
    expect(direction.getAttribute('class')).toBe(`portfolio-side side-${directionCase.side}`);
    expect(screen.getByText('1.2 units').getAttribute('class')).toBe('portfolio-volume');
  });
}

test('the header button hands the row symbol to the chart', () => {
  const { handlers } = renderRow();

  fireEvent.click(openButton());

  expect(handlers.onOpenSymbol).toHaveBeenCalledTimes(1);
  expect(handlers.onOpenSymbol).toHaveBeenCalledWith(SYMBOL);
  expect(handlers.onConfirmClose).not.toHaveBeenCalled();
});

interface LevelCase {
  readonly name: string;
  readonly stopLoss: string | null | undefined;
  readonly takeProfit: string | null | undefined;
  readonly shown: readonly [string, string];
}

const LEVEL_CASES: readonly LevelCase[] = [
  { name: 'both levels are set', stopLoss: '1.0800', takeProfit: '1.0900', shown: ['1.0800', '1.0900'] },
  { name: 'both levels are null', stopLoss: null, takeProfit: null, shown: ['—', '—'] },
  { name: 'both levels are absent', stopLoss: undefined, takeProfit: undefined, shown: ['—', '—'] },
  { name: 'both levels are empty text', stopLoss: '', takeProfit: '', shown: ['', ''] },
];

for (const levelCase of LEVEL_CASES) {
  test(`the figures show the levels when ${levelCase.name}`, () => {
    const { container } = renderRow({
      position: { ...POSITION, stopLoss: levelCase.stopLoss, takeProfit: levelCase.takeProfit },
    });

    expect(figures(container)).toEqual([
      { label: 'P/L', value: '12.50 USD' },
      { label: 'Price', value: '1.0865' },
      { label: 'SL', value: levelCase.shown[0] },
      { label: 'TP', value: levelCase.shown[1] },
      { label: 'Swap', value: '0.25 USD' },
    ]);
  });
}

interface SwapCase {
  readonly name: string;
  readonly swap: string;
  readonly shown: boolean;
  readonly value: string;
}

const SWAP_CASES: readonly SwapCase[] = [
  { name: 'a swap is booked', swap: '0.25', shown: true, value: '0.25 USD' },
  { name: 'the swap reads zero', swap: '0', shown: true, value: '0.00 USD' },
  { name: 'no swap is reported', swap: '', shown: false, value: '' },
];

for (const swapCase of SWAP_CASES) {
  test(`the swap figure appears when ${swapCase.name}`, () => {
    const { container } = renderRow({ position: { ...POSITION, swap: swapCase.swap } });
    const swapTerm = Array.from(container.querySelectorAll('.portfolio-figures dt')).find(
      (term) => term.textContent === 'Swap',
    );

    expect(swapTerm !== undefined).toBe(swapCase.shown);
    if (swapCase.shown) {
      expect(swapTerm?.nextElementSibling?.textContent).toBe(swapCase.value);
    }
  });
}

test('a ready row offers Close, the partial-close caret and Reverse, with no form open', () => {
  renderRow();

  expect(closeButton().disabled).toBe(false);
  expect(closeButton().textContent).toBe('Close');
  expect(closeButton().getAttribute('aria-busy')).toBe('false');
  expect(closeButton().getAttribute('title')).toBeNull();
  expect(caretButton().disabled).toBe(false);
  expect(caretButton().getAttribute('aria-expanded')).toBe('false');
  expect(reverseButton().disabled).toBe(false);
  expect(reverseButton().textContent).toBe('Reverse');
  expect(screen.queryByRole('button', { name: DISMISS_LABEL })).toBeNull();
  expect(screen.queryByRole('menu')).toBeNull();
});

test('a command in flight locks Close, the caret and Reverse', () => {
  renderRow({ commandInFlight: true });

  expectActionsLocked();
});

interface AccountCase {
  readonly name: string;
  readonly account: PortfolioAccount;
  readonly profit: string;
}

const ACCOUNT_CASES: readonly AccountCase[] = [
  { name: 'no account login', account: { ...ACCOUNT, accountLogin: '' }, profit: '12.50 USD' },
  { name: 'no broker server', account: { ...ACCOUNT, brokerServer: '' }, profit: '12.50 USD' },
  {
    name: 'neither login nor broker server',
    account: { ...ACCOUNT, accountLogin: '', brokerServer: '' },
    profit: '12.50 USD',
  },
  { name: 'no account at all', account: undefined, profit: '12.50' },
];

for (const accountCase of ACCOUNT_CASES) {
  test(`a row with ${accountCase.name} is locked and shows the profit it can`, () => {
    const { container } = renderRow({ account: accountCase.account });

    expectActionsLocked();
    expect(figures(container).find((figure) => figure.label === 'P/L')?.value).toBe(accountCase.profit);
  });
}

interface ReverseCase {
  readonly name: string;
  readonly activeSymbol: string | undefined;
  readonly commandInFlight: boolean;
  readonly offered: boolean;
}

const REVERSE_CASES: readonly ReverseCase[] = [
  { name: 'the chart shows its own symbol', activeSymbol: SYMBOL, commandInFlight: false, offered: true },
  { name: 'the chart shows another symbol', activeSymbol: OTHER_SYMBOL, commandInFlight: false, offered: false },
  { name: 'the chart shows no symbol yet', activeSymbol: undefined, commandInFlight: false, offered: false },
  {
    name: 'its own symbol while a command is in flight',
    activeSymbol: SYMBOL,
    commandInFlight: true,
    offered: false,
  },
  {
    name: 'another symbol while a command is in flight',
    activeSymbol: OTHER_SYMBOL,
    commandInFlight: true,
    offered: false,
  },
];

for (const reverseCase of REVERSE_CASES) {
  test(`Reverse is ${reverseCase.offered ? 'offered' : 'withheld'} when ${reverseCase.name}`, () => {
    renderRow({ activeSymbol: reverseCase.activeSymbol, commandInFlight: reverseCase.commandInFlight });

    expect(reverseButton().disabled).toBe(!reverseCase.offered);
  });
}

test('an offered Reverse hands the reversal to the row', () => {
  const { handlers } = renderRow();

  fireEvent.click(reverseButton());

  expect(handlers.onReverse).toHaveBeenCalledTimes(1);
  expect(handlers.onConfirmClose).not.toHaveBeenCalled();
});

interface ClosingCase {
  readonly name: string;
  readonly closing: boolean;
  readonly label: string;
  readonly busy: string;
}

const CLOSING_CASES: readonly ClosingCase[] = [
  { name: 'the close command is in flight', closing: true, label: 'Closing…', busy: 'true' },
  { name: 'no close is in flight', closing: false, label: 'Close', busy: 'false' },
];

for (const closingCase of CLOSING_CASES) {
  test(`Close reads ${closingCase.label} when ${closingCase.name}`, () => {
    renderRow({ closing: closingCase.closing });

    expect(closeButton().textContent).toBe(closingCase.label);
    expect(closeButton().getAttribute('aria-busy')).toBe(closingCase.busy);
  });
}

test('clicking Close asks to confirm closing the whole position', () => {
  const { handlers } = renderRow();

  fireEvent.click(closeButton());

  expect(handlers.onConfirmClose).toHaveBeenCalledTimes(1);
  expect(handlers.onConfirmClose).toHaveBeenCalledWith(null);
  expect(handlers.onClose).not.toHaveBeenCalled();
});

interface CaretCase {
  readonly name: string;
  readonly partialCloseAvailable: boolean;
  readonly position: OpenPosition;
  readonly offered: boolean;
}

const CARET_CASES: readonly CaretCase[] = [
  {
    name: 'the position splits into two minimum lots',
    partialCloseAvailable: true,
    position: POSITION,
    offered: true,
  },
  { name: 'the capability is off', partialCloseAvailable: false, position: POSITION, offered: false },
  {
    name: 'the position reports no minimum lot',
    partialCloseAvailable: true,
    position: { ...POSITION, volumeMin: null },
    offered: false,
  },
  {
    name: 'the position reports no lot step',
    partialCloseAvailable: true,
    position: { ...POSITION, volumeStep: undefined },
    offered: false,
  },
  {
    name: 'one lot is smaller than two minimum lots',
    partialCloseAvailable: true,
    position: { ...POSITION, volume: '0.1' },
    offered: false,
  },
  {
    name: 'the volume is off the lot step',
    partialCloseAvailable: true,
    position: { ...POSITION, volume: '1.25' },
    offered: false,
  },
];

for (const caretCase of CARET_CASES) {
  test(`the partial-close caret is ${caretCase.offered ? 'offered' : 'withheld'} when ${caretCase.name}`, () => {
    renderRow({ partialCloseAvailable: caretCase.partialCloseAvailable, position: caretCase.position });

    expect(screen.queryByRole('button', { name: CARET_LABEL }) !== null).toBe(caretCase.offered);
  });
}

interface PresetCase {
  readonly percent: number;
  readonly volume: string;
}

const PRESET_CASES: readonly PresetCase[] = [
  { percent: 25, volume: '0.3' },
  { percent: 50, volume: '0.6' },
  { percent: 75, volume: '0.9' },
];

for (const presetCase of PRESET_CASES) {
  test(`the ${presetCase.percent}% preset asks to close ${presetCase.volume} of the position`, () => {
    const { handlers } = renderRow();
    fireEvent.click(caretButton());

    fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(`^Close ${presetCase.percent}%`) }));

    expect(handlers.onConfirmClose).toHaveBeenCalledTimes(1);
    expect(handlers.onConfirmClose).toHaveBeenCalledWith(presetCase.volume);
    expect(handlers.onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });
}

test('the custom volume form takes the row over with its heading and its preset volume', () => {
  renderRow();

  openCustomVolumeForm();

  expect(closeButton().disabled).toBe(true);
  expect(closeButton().getAttribute('title')).toBe(FINISH_PARTIAL_FIRST);
  expect(caretButton().disabled).toBe(true);
  expect(reverseButton().disabled).toBe(true);
  expect(popover().getAttribute('aria-label')).toBe(POPOVER_TITLE);
  expect(within(popover()).getByText(POPOVER_TITLE).tagName).toBe('STRONG');
  expect(volumeInput().value).toBe('0.6');
});

test('submitting the custom volume form closes the row with that volume and clears the form', () => {
  const { handlers } = renderRow();
  openCustomVolumeForm();

  fireEvent.submit(popover());

  expect(handlers.onClose).toHaveBeenCalledTimes(1);
  expect(handlers.onClose).toHaveBeenCalledWith('0.6');
  expect(handlers.onConfirmClose).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: DISMISS_LABEL })).toBeNull();
  expect(closeButton().disabled).toBe(false);
  expect(closeButton().getAttribute('title')).toBeNull();
  expect(caretButton().disabled).toBe(false);
  expect(reverseButton().disabled).toBe(false);
});

test('dismissing the custom volume form closes it and sends no close', () => {
  const { handlers } = renderRow();
  openCustomVolumeForm();

  fireEvent.click(screen.getByRole('button', { name: DISMISS_LABEL }));

  expect(screen.queryByRole('button', { name: DISMISS_LABEL })).toBeNull();
  expect(handlers.onClose).not.toHaveBeenCalled();
  expect(handlers.onConfirmClose).not.toHaveBeenCalled();
  expect(closeButton().disabled).toBe(false);
  expect(closeButton().getAttribute('title')).toBeNull();
});

test('unmounting the row takes the custom volume form listeners off the document', () => {
  const added = vi.spyOn(document, 'addEventListener');
  const removed = vi.spyOn(document, 'removeEventListener');
  const { unmount } = renderRow();
  openCustomVolumeForm();

  unmount();

  const formListeners = added.mock.calls.filter(([type]) => type === 'keydown' || type === 'pointerdown');
  expect(formListeners.length).toBeGreaterThan(0);
  for (const [type, listener] of formListeners) {
    expect(removed.mock.calls).toContainEqual([type, listener]);
  }
});
