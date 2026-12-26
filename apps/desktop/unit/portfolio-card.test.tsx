// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ConfirmPositionClose, ConfirmPositionReverse } from '../src/features/execution/ExecutionProvider';
import { closeTargetKey, type ExecutionCommandState } from '../src/features/execution/useExecutionCommands';
import { PortfolioCard } from '../src/features/portfolio/PortfolioCard';
import type { PortfolioAccount } from '../src/features/portfolio/accountAmount';
import type { OpenPosition, PortfolioSnapshot } from '../src/shared/bridge/types';

const ACCOUNT_LOGIN = '50123456';
const BROKER_SERVER = 'Broker-Demo';
const CAPTURED_AT_MS = 1_700_000_000_000;
/** The symbol the chart shows: only the row of this symbol ever offers its Reverse button. */
const ACTIVE_SYMBOL = 'SYM1';

/** The only account fields the card and its rows read. */
const ACCOUNT: PortfolioAccount = {
  accountLogin: ACCOUNT_LOGIN,
  brokerServer: BROKER_SERVER,
  currency: 'USD',
  currencyDigits: 2,
};

/** One open position named by its id; a case overrides only the fields it cares about. */
function position(overrides: Partial<OpenPosition> & Pick<OpenPosition, 'positionId'>): OpenPosition {
  const { positionId, ...rest } = overrides;
  return {
    ticket: positionId,
    positionId,
    symbol: 'EURUSD',
    timeMs: CAPTURED_AT_MS,
    magic: '0',
    side: 'buy',
    volume: '0.10',
    priceOpen: '1.08500',
    priceCurrent: '1.08600',
    profit: '12.50',
    swap: '0.00',
    ...rest,
  };
}

/** `count` positions whose symbols run SYM1, SYM2, … and whose ids run 1001, 1002, …. */
function positions(count: number): OpenPosition[] {
  const list: OpenPosition[] = [];
  for (let index = 0; index < count; index += 1) {
    list.push(position({ positionId: String(1001 + index), symbol: `SYM${index + 1}` }));
  }
  return list;
}

/** The portfolio snapshot the card reads its positions from. */
function snapshot(list: OpenPosition[]): PortfolioSnapshot {
  return {
    accountLogin: ACCOUNT_LOGIN,
    brokerServer: BROKER_SERVER,
    capturedAtMs: CAPTURED_AT_MS,
    positions: list,
    orders: [],
  };
}

type CardProps = ComponentProps<typeof PortfolioCard>;

/** The props of one card render: two rows, and a typed spy for every callback the card hands on. */
function cardProps(overrides: Partial<CardProps> = {}): CardProps {
  return {
    portfolio: snapshot(positions(2)),
    account: ACCOUNT,
    activeSymbol: ACTIVE_SYMBOL,
    onOpenSymbol: vi.fn<(symbol: string) => Promise<void>>(() => Promise.resolve()),
    partialCloseAvailable: false,
    closingTarget: undefined,
    requestClosePosition: vi.fn<ExecutionCommandState['requestClosePosition']>(() => Promise.resolve()),
    confirmPositionClose: vi.fn<ConfirmPositionClose>(),
    confirmPositionReverse: vi.fn<ConfirmPositionReverse>(),
    ...overrides,
  };
}

function renderCard(overrides: Partial<CardProps> = {}) {
  return render(<PortfolioCard {...cardProps(overrides)} />);
}

/** The rows the card rendered, in the order of the portfolio positions. */
function renderedRows(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('.portfolio-item'));
}

/** The row that shows one symbol, so a case names its row by the symbol the trader reads. */
function rowOfSymbol(symbol: string): HTMLElement {
  const row = screen.getByText(symbol).closest<HTMLElement>('.portfolio-item');
  if (row === null) {
    throw new Error(`no row shows the symbol ${symbol}`);
  }
  return row;
}

/** The "N more hidden" line under the list, or null when the card renders no such line. */
function hiddenLine(container: HTMLElement): string | null {
  const line = container.querySelector('.portfolio-more');
  return line === null ? null : (line.textContent ?? '');
}

type RowAction = 'close' | 'reverse' | 'caret';

/** The class of each button a row carries: the two actions plus the partial-close caret. */
const ROW_ACTION_CLASS: Record<RowAction, string> = {
  close: '.portfolio-action',
  reverse: '.portfolio-reverse',
  caret: '.partial-caret',
};

/** One button of a row; a missing button is a rendering failure the test must not pass over. */
function rowButton(row: HTMLElement, action: RowAction): HTMLElement {
  const button = row.querySelector<HTMLElement>(ROW_ACTION_CLASS[action]);
  if (button === null) {
    throw new Error(`the row has no ${action} button`);
  }
  return button;
}

/** The two row actions an in-flight command locks. */
const GATED_ACTIONS: readonly RowAction[] = ['close', 'reverse'];

beforeEach(() => {
  // jsdom has no layout: the partial-close popover's scrollIntoView needs a stand-in.
  Element.prototype.scrollIntoView = vi.fn<() => void>();
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

test('a portfolio without positions renders no card at all', () => {
  const { container } = renderCard({ portfolio: snapshot([]) });

  expect(container.innerHTML).toBe('');
});

/** The heading counts every position the snapshot lists, not only the visible rows. */
const HEADING_CASES: readonly { name: string; count: number; label: string }[] = [
  { name: 'a single position', count: 1, label: '1 position' },
  { name: 'two positions', count: 2, label: '2 positions' },
  { name: 'twelve positions', count: 12, label: '12 positions' },
];

for (const heading of HEADING_CASES) {
  test(`the heading of ${heading.name} reads "${heading.label}"`, () => {
    renderCard({ portfolio: snapshot(positions(heading.count)) });

    expect(screen.getByRole('region', { name: 'Open positions' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Positions' })).toBeTruthy();
    expect(screen.getByText(heading.label).textContent).toBe(heading.label);
  });
}

/** Eight rows are shown; a ninth position stays hidden and is counted on its own line. */
const LIST_CASES: readonly { name: string; count: number; rows: number; more: string | null }[] = [
  { name: 'two positions', count: 2, rows: 2, more: null },
  { name: 'exactly eight positions', count: 8, rows: 8, more: null },
  { name: 'nine positions', count: 9, rows: 8, more: '1 more hidden' },
  { name: 'twelve positions', count: 12, rows: 8, more: '4 more hidden' },
];

for (const listed of LIST_CASES) {
  test(`${listed.name} show ${listed.rows} rows and ${listed.more ?? 'no hidden line'}`, () => {
    const { container } = renderCard({ portfolio: snapshot(positions(listed.count)) });

    expect(renderedRows(container).length).toBe(listed.rows);
    expect(screen.getByText(`SYM${listed.rows}`)).toBeTruthy();
    expect(screen.queryByText(`SYM${listed.rows + 1}`)).toBeNull();
    expect(hiddenLine(container)).toBe(listed.more);
  });
}

/** Only the row whose position key matches the closing target reads Closing… as busy. */
const CLOSING_CASES: readonly { name: string; closingTarget: string | undefined; states: readonly string[] }[] = [
  { name: 'no close in flight', closingTarget: undefined, states: ['false|Close', 'false|Close'] },
  {
    name: 'the first position closing',
    closingTarget: closeTargetKey('1001'),
    states: ['true|Closing…', 'false|Close'],
  },
  {
    name: 'the second position closing',
    closingTarget: closeTargetKey('1002'),
    states: ['false|Close', 'true|Closing…'],
  },
  {
    name: 'a position the card does not list closing',
    closingTarget: closeTargetKey('1099'),
    states: ['false|Close', 'false|Close'],
  },
];

for (const closing of CLOSING_CASES) {
  test(`with ${closing.name} each row shows its own busy state`, () => {
    const { container } = renderCard({ closingTarget: closing.closingTarget });

    const states = renderedRows(container).map((row) => {
      const button = rowButton(row, 'close');
      return `${button.getAttribute('aria-busy')}|${button.textContent}`;
    });
    expect(states).toEqual(closing.states);
  });
}

/** The symbols the default card lists, in row order. */
const ROW_SYMBOLS: readonly string[] = ['SYM1', 'SYM2'];

/**
 * Any in-flight close locks every row, whether or not the card lists the target position.
 * Independently of that gate, Reverse stays withheld on every row the active symbol does not name.
 */
const GATE_CASES: readonly { name: string; closingTarget: string | undefined; disabled: boolean }[] = [
  { name: 'no close in flight', closingTarget: undefined, disabled: false },
  { name: 'the second position closing', closingTarget: closeTargetKey('1002'), disabled: true },
  { name: 'a position the card does not list closing', closingTarget: closeTargetKey('1099'), disabled: true },
];

for (const gate of GATE_CASES) {
  test(`with ${gate.name} every row action button is disabled: ${gate.disabled}`, () => {
    const { container } = renderCard({ closingTarget: gate.closingTarget });

    const rows = renderedRows(container);
    expect(rows.length).toBe(ROW_SYMBOLS.length);
    rows.forEach((row, index) => {
      const symbol = ROW_SYMBOLS[index];
      for (const action of GATED_ACTIONS) {
        const locked = gate.disabled || (action === 'reverse' && symbol !== ACTIVE_SYMBOL);
        expect(rowButton(row, action).hasAttribute('disabled'), `${action} of ${symbol}`).toBe(locked);
      }
    });
  });
}

test('each close button asks to confirm closing its own position, in row order', () => {
  const confirmPositionClose = vi.fn<ConfirmPositionClose>();
  renderCard({ confirmPositionClose });

  fireEvent.click(rowButton(rowOfSymbol('SYM1'), 'close'));
  fireEvent.click(rowButton(rowOfSymbol('SYM2'), 'close'));

  expect(confirmPositionClose.mock.calls).toEqual([
    ['1001', null],
    ['1002', null],
  ]);
});

test('the reverse button asks to reverse the position of the active symbol', () => {
  const confirmPositionReverse = vi.fn<ConfirmPositionReverse>();
  renderCard({ activeSymbol: 'SYM2', confirmPositionReverse });

  fireEvent.click(rowButton(rowOfSymbol('SYM2'), 'reverse'));

  expect(confirmPositionReverse.mock.calls).toEqual([['1002']]);
});

/** A position the broker lot step lets the trader split, so its row offers partial close. */
const SPLITTABLE: Partial<OpenPosition> = { volume: '0.20', volumeMin: '0.01', volumeStep: '0.01' };

test('a custom partial close sends the portfolio source, the row position and the chosen volume', () => {
  const requestClosePosition = vi.fn<ExecutionCommandState['requestClosePosition']>(() => Promise.resolve());
  const { container } = renderCard({
    portfolio: snapshot([
      position({ positionId: '1001', symbol: 'SYM1' }),
      position({ positionId: '1002', symbol: 'SYM2', ...SPLITTABLE }),
    ]),
    partialCloseAvailable: true,
    requestClosePosition,
  });

  fireEvent.click(rowButton(rowOfSymbol('SYM2'), 'caret'));
  fireEvent.click(screen.getByText('Custom volume…'));
  const form = container.querySelector('form.partial-popover');
  if (form === null) {
    throw new Error('the custom volume form did not open');
  }
  // The form opens on half the position: 0.20 split in two is the 0.1 this submit sends.
  fireEvent.submit(form);

  expect(requestClosePosition.mock.calls).toEqual([['portfolio', '1002', undefined, '0.1']]);
});
