// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PortfolioRow } from '../src/features/portfolio/PortfolioRow';
import type { PortfolioAccount } from '../src/features/portfolio/accountAmount';
import type { OpenPosition } from '../src/shared/bridge/types';
import { MINUS_SIGN } from '../src/shared/format';

/** The connected account: the identity the command gate reads, and the money format of the figures. */
const ACCOUNT: NonNullable<PortfolioAccount> = {
  accountLogin: '50123456',
  brokerServer: 'Broker-Demo',
  currency: 'USD',
  currencyDigits: 2,
};

/** A bought position the broker lets split (0.50 lots, 0.01 minimum, 0.01 step) that charged no swap. */
const OPEN_POSITION: OpenPosition = {
  ticket: '1001',
  positionId: '1001',
  symbol: 'EURUSD',
  timeMs: 1_700_000_000_000,
  magic: '0',
  side: 'buy',
  volume: '0.50',
  priceOpen: '1.08500',
  priceCurrent: '1.08620',
  profit: '120.50',
  swap: '',
  stopLoss: '1.08000',
  takeProfit: '1.09000',
  volumeMin: '0.01',
  volumeStep: '0.01',
};

/** The texts and names the row shows, as the tests read them back. */
const CLOSING_TEXT = 'Closing…';
const FINISH_PARTIAL_FIRST = 'Finish or cancel the partial close first';
const PARTIAL_CARET = 'Close part of position';
const POPOVER_TITLE = 'Close part of EURUSD BUY';
const EMPTY_FIGURE = '—';
const OPEN_CHART = 'Open EURUSD chart';

type RowProps = ComponentProps<typeof PortfolioRow>;

let restoreScrollIntoView: (() => void) | undefined;

beforeEach(() => {
  // jsdom has no layout, so the popover's scroll-into-view call needs an answer while it is mounted.
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn<Element['scrollIntoView']>();
  restoreScrollIntoView = () => {
    Element.prototype.scrollIntoView = original;
  };
});

afterEach(() => {
  cleanup();
  restoreScrollIntoView?.();
  restoreScrollIntoView = undefined;
});

function positionWith(overrides: Partial<OpenPosition>): OpenPosition {
  return { ...OPEN_POSITION, ...overrides };
}

/** Mounts the row with every prop at its open-position default; each case overrides only what it reads. */
function renderRow(overrides: Partial<RowProps> = {}) {
  const onOpenSymbol = vi.fn<(symbol: string) => Promise<void>>(() => Promise.resolve());
  const onClose = vi.fn<(volume: string | null) => Promise<void>>(() => Promise.resolve());
  const onConfirmClose = vi.fn<(volume: string | null) => void>();
  const onReverse = vi.fn<() => void>();
  const props: RowProps = {
    position: OPEN_POSITION,
    account: ACCOUNT,
    activeSymbol: 'EURUSD',
    partialCloseAvailable: true,
    closing: false,
    commandInFlight: false,
    onOpenSymbol,
    onClose,
    onConfirmClose,
    onReverse,
    ...overrides,
  };
  render(<PortfolioRow {...props} />);
  return { onOpenSymbol, onClose, onConfirmClose, onReverse };
}

function buttonNamed(name: string): HTMLButtonElement {
  const button = screen.getByRole('button', { name });
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`${name} is not a button`);
  }
  return button;
}

/** The figure list's value beside `label`. */
function figureText(label: string): string | null {
  const term = screen.getByText(label, { selector: 'dt' });
  return term.nextElementSibling?.textContent ?? null;
}

/** The menu item whose text starts with `text`; a preset item carries its volume in a second span. */
function menuItem(text: string): HTMLElement {
  const item = screen.getAllByRole('menuitem').find((candidate) => candidate.textContent?.startsWith(text));
  if (!item) {
    throw new Error(`no menu item starting with ${text}`);
  }
  return item;
}

function volumeField(): HTMLInputElement {
  const field = screen.getByRole('textbox', { name: 'Volume to close' });
  if (!(field instanceof HTMLInputElement)) {
    throw new Error('the volume field is not an input');
  }
  return field;
}

function popoverForm(): HTMLFormElement {
  const form = screen.getByText(POPOVER_TITLE).closest('form');
  if (!(form instanceof HTMLFormElement)) {
    throw new Error('the popover title is not inside a form');
  }
  return form;
}

/** Opens the caret menu and the custom-volume popover the row offers while it is unlocked. */
function openCustomVolume(): void {
  fireEvent.click(buttonNamed(PARTIAL_CARET));
  fireEvent.click(menuItem('Custom volume'));
}

test('the row shows the symbol, direction, volume and figures of an open position', () => {
  renderRow();

  expect(buttonNamed(OPEN_CHART).textContent).toBe('EURUSDlong0.5 units');
  expect(buttonNamed('Close').className).toBe('action-button portfolio-action');
  expect(buttonNamed('Reverse').className).toBe('action-button portfolio-reverse');
  expect(buttonNamed(PARTIAL_CARET).className).toBe('action-button partial-caret');
  expect(figureText('P/L')).toBe('120.50 USD');
  expect(figureText('Price')).toBe('1.08620');
  expect(figureText('SL')).toBe('1.08000');
  expect(figureText('TP')).toBe('1.09000');
});

test('a missing account leaves the profit formatted without a currency', () => {
  renderRow({ account: undefined, position: positionWith({ profit: '-45.3' }) });

  expect(figureText('P/L')).toBe(`${MINUS_SIGN}45.30`);
});

const SWAP_CASES: readonly { swap: string; figure: string }[] = [
  { swap: '-1.25', figure: `${MINUS_SIGN}1.25 USD` },
  { swap: '0.00', figure: '0.00 USD' },
];

for (const swapCase of SWAP_CASES) {
  test(`a swap of ${swapCase.swap} shows ${swapCase.figure}`, () => {
    renderRow({ position: positionWith({ swap: swapCase.swap }) });

    expect(figureText('Swap')).toBe(swapCase.figure);
  });
}

test('a position with an empty swap text lists no Swap figure', () => {
  renderRow({ position: positionWith({ swap: '' }) });

  expect(screen.queryByText('Swap')).toBeNull();
});

const LEVEL_CASES: readonly {
  name: string;
  stopLoss?: string | null;
  takeProfit?: string | null;
  stopText: string;
  takeText: string;
}[] = [
  { name: 'reported levels', stopLoss: '1.08000', takeProfit: '1.09000', stopText: '1.08000', takeText: '1.09000' },
  {
    name: 'a null stop loss and no take profit',
    stopLoss: null,
    takeProfit: undefined,
    stopText: EMPTY_FIGURE,
    takeText: EMPTY_FIGURE,
  },
  { name: 'a zero level text', stopLoss: '0', takeProfit: '0', stopText: '0', takeText: '0' },
];

for (const levelCase of LEVEL_CASES) {
  test(`the SL and TP figures show ${levelCase.name}`, () => {
    renderRow({ position: positionWith({ stopLoss: levelCase.stopLoss, takeProfit: levelCase.takeProfit }) });

    expect(figureText('SL')).toBe(levelCase.stopText);
    expect(figureText('TP')).toBe(levelCase.takeText);
  });
}

const DIRECTION_CASES: readonly { side: string; direction: string }[] = [
  { side: 'buy', direction: 'long' },
  { side: 'sell', direction: 'short' },
  { side: 'balance', direction: 'balance' },
];

for (const directionCase of DIRECTION_CASES) {
  test(`a ${directionCase.side} position reads ${directionCase.direction}`, () => {
    renderRow({ position: positionWith({ side: directionCase.side }) });

    const side = buttonNamed(OPEN_CHART).querySelector('.portfolio-side');
    expect(side?.textContent).toBe(directionCase.direction);
    expect(side?.className).toBe(`portfolio-side side-${directionCase.side}`);
  });
}

test('the header button opens the row symbol on the chart', () => {
  const { onOpenSymbol } = renderRow();

  fireEvent.click(buttonNamed(OPEN_CHART));

  expect(onOpenSymbol).toHaveBeenCalledTimes(1);
  expect(onOpenSymbol).toHaveBeenCalledWith('EURUSD');
});

const LOCK_CASES: readonly {
  name: string;
  account: PortfolioAccount;
  commandInFlight: boolean;
  locked: boolean;
}[] = [
  { name: 'a missing account', account: undefined, commandInFlight: false, locked: true },
  { name: 'no account login', account: { ...ACCOUNT, accountLogin: '' }, commandInFlight: false, locked: true },
  { name: 'no broker server', account: { ...ACCOUNT, brokerServer: '' }, commandInFlight: false, locked: true },
  { name: 'a command in flight', account: ACCOUNT, commandInFlight: true, locked: true },
  { name: 'a complete account', account: ACCOUNT, commandInFlight: false, locked: false },
];

for (const lockCase of LOCK_CASES) {
  test(`the trade actions are ${lockCase.locked ? 'locked' : 'open'} with ${lockCase.name}`, () => {
    renderRow({ account: lockCase.account, commandInFlight: lockCase.commandInFlight });

    expect(buttonNamed('Close').disabled).toBe(lockCase.locked);
    expect(buttonNamed(PARTIAL_CARET).disabled).toBe(lockCase.locked);
    expect(buttonNamed('Reverse').disabled).toBe(lockCase.locked);
    expect(buttonNamed(OPEN_CHART).disabled).toBe(false);
  });
}

test('the close button reads Closing… and marks itself busy while the close is in flight', () => {
  renderRow({ closing: true });

  const close = buttonNamed(CLOSING_TEXT);
  expect(close.getAttribute('aria-busy')).toBe('true');
  expect(close.disabled).toBe(false);
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
});

test('the close button reads Close, is not busy and carries no title while no partial close is open', () => {
  renderRow();

  const close = buttonNamed('Close');
  expect(close.getAttribute('aria-busy')).toBe('false');
  expect(close.getAttribute('title')).toBeNull();
});

test('the close button asks to close the whole position', () => {
  const { onConfirmClose, onClose } = renderRow();

  fireEvent.click(buttonNamed('Close'));

  expect(onConfirmClose).toHaveBeenCalledTimes(1);
  expect(onConfirmClose).toHaveBeenCalledWith(null);
  expect(onClose).not.toHaveBeenCalled();
});

const REVERSE_CASES: readonly { name: string; activeSymbol: string | undefined; disabled: boolean }[] = [
  { name: 'the chart shows the row symbol', activeSymbol: 'EURUSD', disabled: false },
  { name: 'the chart shows another symbol', activeSymbol: 'GBPUSD', disabled: true },
  { name: 'no chart symbol is active', activeSymbol: undefined, disabled: true },
];

for (const reverseCase of REVERSE_CASES) {
  test(`reverse is ${reverseCase.disabled ? 'unavailable' : 'available'} when ${reverseCase.name}`, () => {
    renderRow({ activeSymbol: reverseCase.activeSymbol });

    expect(buttonNamed('Reverse').disabled).toBe(reverseCase.disabled);
  });
}

test('the reverse button asks to reverse the position', () => {
  const { onReverse } = renderRow();

  fireEvent.click(buttonNamed('Reverse'));

  expect(onReverse).toHaveBeenCalledTimes(1);
});

const PARTIAL_CASES: readonly {
  name: string;
  position: OpenPosition;
  partialCloseAvailable: boolean;
  offered: boolean;
}[] = [
  { name: 'the capability is off', position: OPEN_POSITION, partialCloseAvailable: false, offered: false },
  {
    name: 'the broker reported no minimum lot',
    position: positionWith({ volumeMin: undefined }),
    partialCloseAvailable: true,
    offered: false,
  },
  {
    name: 'the broker reported no lot step',
    position: positionWith({ volumeStep: null }),
    partialCloseAvailable: true,
    offered: false,
  },
  {
    name: 'the position is a single minimum lot',
    position: positionWith({ volume: '0.01' }),
    partialCloseAvailable: true,
    offered: false,
  },
  {
    name: 'the capability is on and the position splits',
    position: OPEN_POSITION,
    partialCloseAvailable: true,
    offered: true,
  },
];

for (const partialCase of PARTIAL_CASES) {
  test(`partial close is ${partialCase.offered ? 'offered' : 'not offered'} when ${partialCase.name}`, () => {
    renderRow({ position: partialCase.position, partialCloseAvailable: partialCase.partialCloseAvailable });

    expect(screen.queryByRole('button', { name: PARTIAL_CARET }) !== null).toBe(partialCase.offered);
  });
}

test('the caret menu closes the chosen part of the position', () => {
  const { onConfirmClose, onClose } = renderRow();

  fireEvent.click(buttonNamed(PARTIAL_CARET));
  fireEvent.click(menuItem('Close 50%'));

  expect(onConfirmClose).toHaveBeenCalledTimes(1);
  expect(onConfirmClose).toHaveBeenCalledWith('0.25');
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.queryByRole('menu')).toBeNull();
});

test('the custom volume popover disables the row actions until it sends its volume', () => {
  const { onClose, onConfirmClose } = renderRow();
  const close = buttonNamed('Close');
  const reverse = buttonNamed('Reverse');
  const caret = buttonNamed(PARTIAL_CARET);

  openCustomVolume();

  expect(close.disabled).toBe(true);
  expect(close.getAttribute('title')).toBe(FINISH_PARTIAL_FIRST);
  expect(caret.disabled).toBe(true);
  expect(reverse.disabled).toBe(true);
  expect(volumeField().value).toBe('0.25');

  fireEvent.submit(popoverForm());

  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledWith('0.25');
  expect(onConfirmClose).not.toHaveBeenCalled();
  expect(screen.queryByText(POPOVER_TITLE)).toBeNull();
  expect(close.disabled).toBe(false);
  expect(close.getAttribute('title')).toBeNull();
  expect(reverse.disabled).toBe(false);
});

test('the custom volume popover closes the whole position when the form asks for every lot', () => {
  const { onClose } = renderRow();

  openCustomVolume();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  fireEvent.submit(popoverForm());

  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledWith(null);
});

test('cancelling the custom volume popover sends no close', () => {
  const { onClose, onConfirmClose } = renderRow();

  openCustomVolume();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  expect(screen.queryByText(POPOVER_TITLE)).toBeNull();
  expect(buttonNamed('Close').disabled).toBe(false);
  expect(onClose).not.toHaveBeenCalled();
  expect(onConfirmClose).not.toHaveBeenCalled();
});

test('the row drops the popover document listeners when it unmounts', () => {
  renderRow();
  openCustomVolume();
  const removed = vi.spyOn(document, 'removeEventListener');

  cleanup();

  expect(removed).toHaveBeenCalledWith('keydown', expect.any(Function));
  expect(removed).toHaveBeenCalledWith('pointerdown', expect.any(Function));
  removed.mockRestore();
});
