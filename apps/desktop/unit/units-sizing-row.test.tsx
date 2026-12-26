// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { afterEach, expect, test, vi, type Mock } from 'vitest';
import { UnitsSizingRow } from '../src/features/order-ticket/sizing/UnitsSizingRow';
import type { RiskUnitsMode, UnitsMode } from '../src/features/order-ticket/sizing/unitsMode';
import type { BrokerSymbol } from '../src/shared/bridge/types';

/** A lot-stepped symbol: its minimum volume is the step, its maximum the Units field's own cap. */
const INSTRUMENT: BrokerSymbol = {
  symbol: 'EURUSD',
  description: 'Euro vs US Dollar',
  digits: 5,
  tickSize: '0.00001',
  pointSize: '0.00001',
  contractSize: '100000',
  volumeMin: '0.1',
  volumeMax: '50',
  volumeStep: '0.1',
  stopsLevel: 0,
  freezeLevel: 0,
  fillingMode: 1,
  orderMode: 3,
  expirationMode: 0,
  tradeExecution: 1,
  tradeMode: 4,
};

/** What one mode shows on the row label, in the field and on the in-field indicator. */
interface ModeCopy {
  readonly name: string;
  readonly unitsMode: UnitsMode;
  readonly rowLabel: string;
  readonly inputLabel: string;
  readonly placeholder: string;
  readonly indicator: string;
}

const MODE_COPY: readonly ModeCopy[] = [
  {
    name: 'the manual units mode',
    unitsMode: 'units',
    rowLabel: 'Units',
    inputLabel: 'Units',
    placeholder: 'Lots',
    indicator: 'Units',
  },
  {
    name: 'the money risk mode',
    unitsMode: 'money',
    rowLabel: 'Risk',
    inputLabel: 'Risk amount',
    placeholder: 'Amount',
    indicator: 'Risk, USD',
  },
  {
    name: 'the percent-of-equity mode',
    unitsMode: 'equity',
    rowLabel: 'Risk',
    inputLabel: 'Risk percent',
    placeholder: 'Percent',
    indicator: 'Risk, % equity',
  },
];

/** The copy the table above expects of the mode a case renders. */
function copyOf(unitsMode: UnitsMode): ModeCopy {
  const copy = MODE_COPY.find((mode) => mode.unitsMode === unitsMode);
  if (!copy) {
    throw new Error(`no copy table for ${unitsMode}`);
  }
  return copy;
}

/** The props a case varies; the rest of the row keeps the ticket's own values. */
interface RowProps {
  unitsMode: UnitsMode;
  orderVolume: string;
  riskAmount: string;
  currency: string | undefined;
  instrument: BrokerSymbol | undefined;
  /** The sizing mode the swap button returns to while the row is in Units mode. */
  unitsAuto: RiskUnitsMode;
}

const ROW_PROPS: RowProps = {
  unitsMode: 'units',
  orderVolume: '0.50',
  riskAmount: '100.00',
  currency: 'USD',
  instrument: INSTRUMENT,
  unitsAuto: 'equity',
};

/** Every callback the row reports to, so a case reads which of them a gesture reached. */
interface RowSpies {
  readonly setOrderVolume: Mock<Dispatch<SetStateAction<string>>>;
  readonly setVolumeManual: Mock<Dispatch<SetStateAction<boolean>>>;
  readonly setRiskAmount: Mock<(value: string) => void>;
  readonly applyUnitsMode: Mock<(mode: UnitsMode) => void>;
}

interface RenderedRow {
  readonly spies: RowSpies;
  /** The number field holding the lot volume or the risk amount. */
  readonly field: HTMLInputElement;
  /** The row label button, which doubles as the sizing-mode menu trigger. */
  readonly labelTrigger: HTMLElement;
  /** The in-field indicator, the menu's second trigger. */
  readonly indicatorTrigger: HTMLElement;
}

/** The number field the row gives a mode's label. */
function numberField(label: string): HTMLInputElement {
  const field = screen.getByLabelText(label);
  if (!(field instanceof HTMLInputElement)) {
    throw new Error(`expected a number field labelled ${label}`);
  }
  return field;
}

function renderRow(overrides: Partial<RowProps> = {}): RenderedRow {
  const props = { ...ROW_PROPS, ...overrides };
  const copy = copyOf(props.unitsMode);
  const spies: RowSpies = {
    setOrderVolume: vi.fn<Dispatch<SetStateAction<string>>>(),
    setVolumeManual: vi.fn<Dispatch<SetStateAction<boolean>>>(),
    setRiskAmount: vi.fn<(value: string) => void>(),
    applyUnitsMode: vi.fn<(mode: UnitsMode) => void>(),
  };
  const unitsAutoMode: RefObject<RiskUnitsMode> = { current: props.unitsAuto };
  render(
    <UnitsSizingRow
      instrument={props.instrument}
      unitsMode={props.unitsMode}
      orderVolume={props.orderVolume}
      riskAmount={props.riskAmount}
      setOrderVolume={spies.setOrderVolume}
      setVolumeManual={spies.setVolumeManual}
      setRiskAmount={spies.setRiskAmount}
      applyUnitsMode={spies.applyUnitsMode}
      currency={props.currency}
      unitsAutoMode={unitsAutoMode}
    />,
  );
  return {
    spies,
    field: numberField(copy.inputLabel),
    labelTrigger: screen.getByRole('button', { name: copy.rowLabel }),
    indicatorTrigger: screen.getByRole('button', { name: 'Sizing mode' }),
  };
}

/** The text an element shows, with the caret element's whitespace dropped. */
function shownText(element: HTMLElement): string {
  return (element.textContent ?? '').trim();
}

/**
 * Hands the field a value its number type would drop (spaces, words), the way the handler reads it. React's own
 * value setter stays in place, so restoring the controlled value after the event neither throws nor leaks.
 */
function handValue(field: HTMLInputElement, typed: string): void {
  const own = Object.getOwnPropertyDescriptor(field, 'value');
  Object.defineProperty(field, 'value', {
    configurable: true,
    get: () => typed,
    set: (next: string) => {
      own?.set?.call(field, next);
    },
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

for (const mode of MODE_COPY) {
  test(`${mode.name} shows its copy on the label, the field and the indicator`, () => {
    const row = renderRow({ unitsMode: mode.unitsMode });

    expect(shownText(row.labelTrigger)).toBe(mode.rowLabel);
    expect(row.field.placeholder).toBe(mode.placeholder);
    expect(row.field.getAttribute('aria-label')).toBe(mode.inputLabel);
    expect(shownText(row.indicatorTrigger)).toBe(mode.indicator);
    expect(row.labelTrigger.querySelector('svg.ticket-caret')).not.toBeNull();
    expect(row.indicatorTrigger.querySelector('svg.ticket-caret')).not.toBeNull();
  });
}

test('the money indicator names the account currency, and CCY while the account reports none', () => {
  renderRow({ unitsMode: 'money', currency: 'EUR' });
  expect(shownText(screen.getByRole('button', { name: 'Sizing mode' }))).toBe('Risk, EUR');

  cleanup();
  renderRow({ unitsMode: 'money', currency: undefined });
  expect(shownText(screen.getByRole('button', { name: 'Sizing mode' }))).toBe('Risk, CCY');
});

test('the field is a decimal number field with the spell-checker off', () => {
  const row = renderRow();

  expect(row.field.type).toBe('number');
  expect(row.field.getAttribute('inputmode')).toBe('decimal');
  expect(row.field.getAttribute('autocomplete')).toBe('one-time-code');
  expect(row.field.getAttribute('autocorrect')).toBe('off');
  expect(row.field.getAttribute('autocapitalize')).toBe('off');
  expect(row.field.getAttribute('spellcheck')).toBe('false');
});

/** One mode's field: the bounds and step it carries (null = the attribute is left off) and the value it shows. */
interface FieldCase {
  readonly name: string;
  readonly unitsMode: UnitsMode;
  readonly instrument: BrokerSymbol | undefined;
  readonly min: string | null;
  readonly max: string | null;
  readonly step: string;
  readonly value: string;
}

const FIELD_CASES: readonly FieldCase[] = [
  {
    name: 'Units mode with a symbol',
    unitsMode: 'units',
    instrument: INSTRUMENT,
    min: '0.1',
    max: '50',
    step: '0.1',
    value: '0.50',
  },
  {
    name: 'Units mode without symbol metadata',
    unitsMode: 'units',
    instrument: undefined,
    min: null,
    max: null,
    step: 'any',
    value: '0.50',
  },
  {
    name: 'money mode',
    unitsMode: 'money',
    instrument: INSTRUMENT,
    min: null,
    max: null,
    step: 'any',
    value: '100.00',
  },
  {
    name: 'equity mode',
    unitsMode: 'equity',
    instrument: INSTRUMENT,
    min: '0',
    max: '100',
    step: 'any',
    value: '100.00',
  },
];

for (const fieldCase of FIELD_CASES) {
  test(`the field of ${fieldCase.name} carries its own bounds, step and value`, () => {
    const row = renderRow({ unitsMode: fieldCase.unitsMode, instrument: fieldCase.instrument });

    expect(row.field.getAttribute('min')).toBe(fieldCase.min);
    expect(row.field.getAttribute('max')).toBe(fieldCase.max);
    expect(row.field.getAttribute('step')).toBe(fieldCase.step);
    expect(row.field.value).toBe(fieldCase.value);
  });
}

/** One swap: the mode the row is in, the automatic mode it remembers, and the mode the button enters. */
interface SwapCase {
  readonly name: string;
  readonly unitsMode: UnitsMode;
  readonly unitsAuto: RiskUnitsMode;
  readonly applied: UnitsMode;
  readonly swapLabel: string;
}

const SWAP_CASES: readonly SwapCase[] = [
  {
    name: 'a manual row remembering the equity mode',
    unitsMode: 'units',
    unitsAuto: 'equity',
    applied: 'equity',
    swapLabel: 'Switch to automatic sizing',
  },
  {
    name: 'a manual row remembering the money mode',
    unitsMode: 'units',
    unitsAuto: 'money',
    applied: 'money',
    swapLabel: 'Switch to automatic sizing',
  },
  {
    name: 'a money row remembering the equity mode',
    unitsMode: 'money',
    unitsAuto: 'equity',
    applied: 'units',
    swapLabel: 'Enter units manually',
  },
  {
    name: 'an equity row remembering the money mode',
    unitsMode: 'equity',
    unitsAuto: 'money',
    applied: 'units',
    swapLabel: 'Enter units manually',
  },
];

for (const swapCase of SWAP_CASES) {
  test(`the swap button of ${swapCase.name} names and enters the ${swapCase.applied} mode`, () => {
    const row = renderRow({ unitsMode: swapCase.unitsMode, unitsAuto: swapCase.unitsAuto });
    const swap = screen.getByText('⇄');

    expect(swap.getAttribute('aria-label')).toBe(swapCase.swapLabel);
    expect(swap.getAttribute('title')).toBe(swapCase.swapLabel);

    fireEvent.click(swap);

    expect(row.spies.applyUnitsMode).toHaveBeenCalledTimes(1);
    expect(row.spies.applyUnitsMode).toHaveBeenCalledWith(swapCase.applied);
  });
}

test('the menu stays shut, and both triggers report it, until one of them is pressed', () => {
  const row = renderRow();

  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryAllByRole('menuitemradio')).toEqual([]);
  expect(row.labelTrigger.getAttribute('aria-expanded')).toBe('false');
  expect(row.indicatorTrigger.getAttribute('aria-expanded')).toBe('false');
});

test('the row label opens the sizing-mode menu, marking both triggers expanded', () => {
  const row = renderRow();
  fireEvent.click(row.labelTrigger);

  expect(screen.getByRole('menu').getAttribute('aria-label')).toBe('Sizing mode');
  expect(row.labelTrigger.getAttribute('aria-expanded')).toBe('true');
  expect(row.indicatorTrigger.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getAllByRole('menuitemradio')).toHaveLength(3);
  expect(screen.getByRole('menuitemradio', { name: /^Units/ }).getAttribute('aria-checked')).toBe('true');
});

test('the in-field indicator opens the same menu as the row label', () => {
  const row = renderRow();
  fireEvent.click(row.indicatorTrigger);

  expect(screen.getByRole('menu')).not.toBeNull();
  expect(row.indicatorTrigger.getAttribute('aria-expanded')).toBe('true');
  expect(row.labelTrigger.getAttribute('aria-expanded')).toBe('true');
});

/** One pick from the open menu: which trigger opened it, what is chosen and where focus lands afterwards. */
interface SelectCase {
  readonly name: string;
  readonly openedBy: 'label' | 'indicator';
  readonly pick: string;
  readonly applied: UnitsMode;
}

const SELECT_CASES: readonly SelectCase[] = [
  { name: 'a pick of Units from the label trigger', openedBy: 'label', pick: 'Units', applied: 'units' },
  {
    name: 'a pick of Risk, % equity from the label trigger',
    openedBy: 'label',
    pick: 'Risk, % equity',
    applied: 'equity',
  },
  {
    name: 'a pick of Risk, % equity from the indicator trigger',
    openedBy: 'indicator',
    pick: 'Risk, % equity',
    applied: 'equity',
  },
];

for (const selectCase of SELECT_CASES) {
  test(`${selectCase.name} applies the mode, shuts the menu and returns focus to its trigger`, () => {
    const row = renderRow();
    const trigger = selectCase.openedBy === 'label' ? row.labelTrigger : row.indicatorTrigger;
    fireEvent.click(trigger);

    const item = screen.getByRole('menuitemradio', { name: new RegExp(`^${selectCase.pick}`) });
    fireEvent.click(item);

    expect(row.spies.applyUnitsMode).toHaveBeenCalledTimes(1);
    expect(row.spies.applyUnitsMode).toHaveBeenCalledWith(selectCase.applied);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(row.labelTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(row.indicatorTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });
}

/** One edit of the field and what each setter must hear; an empty list means the setter stays untouched. */
interface TypingCase {
  readonly name: string;
  readonly unitsMode: UnitsMode;
  readonly typed: string;
  /** True for a value the number field's DOM would drop, which the case hands the handler verbatim. */
  readonly handed: boolean;
  readonly orderVolume: readonly string[];
  readonly volumeManual: readonly boolean[];
  readonly riskAmount: readonly string[];
}

const TYPING_CASES: readonly TypingCase[] = [
  {
    name: 'a lot volume',
    unitsMode: 'units',
    typed: '0.5',
    handed: false,
    orderVolume: ['0.5'],
    volumeManual: [true],
    riskAmount: [],
  },
  {
    name: 'a cleared field',
    unitsMode: 'units',
    typed: '',
    handed: false,
    orderVolume: [''],
    volumeManual: [false],
    riskAmount: [],
  },
  {
    name: 'a field of spaces',
    unitsMode: 'units',
    typed: '   ',
    handed: true,
    orderVolume: ['   '],
    volumeManual: [false],
    riskAmount: [],
  },
  {
    name: 'a field of words',
    unitsMode: 'units',
    typed: 'Stryker was here!',
    handed: true,
    orderVolume: ['Stryker was here!'],
    volumeManual: [true],
    riskAmount: [],
  },
  {
    name: 'a money amount',
    unitsMode: 'money',
    typed: '250',
    handed: false,
    orderVolume: [],
    volumeManual: [],
    riskAmount: ['250'],
  },
  {
    name: 'an equity percent',
    unitsMode: 'equity',
    typed: '12.5',
    handed: false,
    orderVolume: [],
    volumeManual: [],
    riskAmount: ['12.5'],
  },
];

/** What the field's handler reported to each setter: one call per listed value, none for an empty list. */
function expectTyping(spies: RowSpies, typingCase: TypingCase): void {
  expectCalls(spies.setOrderVolume, typingCase.orderVolume);
  expectCalls(spies.setVolumeManual, typingCase.volumeManual);
  expectCalls(spies.setRiskAmount, typingCase.riskAmount);
}

/** The values one setter heard: exactly as many calls as listed, each carrying the listed value. */
function expectCalls(spy: Mock, values: readonly (string | boolean)[]): void {
  expect(spy).toHaveBeenCalledTimes(values.length);
  for (const value of values) {
    expect(spy).toHaveBeenCalledWith(value);
  }
}

for (const typingCase of TYPING_CASES) {
  test(`typing ${typingCase.name} reports only to the setters of ${typingCase.unitsMode} mode`, () => {
    const row = renderRow({ unitsMode: typingCase.unitsMode });

    if (typingCase.handed) {
      handValue(row.field, typingCase.typed);
      fireEvent.change(row.field);
    } else {
      fireEvent.change(row.field, { target: { value: typingCase.typed } });
    }

    expectTyping(row.spies, typingCase);
  });
}

test('closing the row with the menu open takes the menu and its document listeners with it', () => {
  const row = renderRow();
  fireEvent.click(row.labelTrigger);
  expect(screen.getByRole('menu')).not.toBeNull();

  cleanup();

  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.mouseDown(document.body);
  fireEvent.keyDown(document, { key: 'Escape' });
});
