// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Component, useEffect, type ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { useSizingModeMenu } from '../src/features/order-ticket/sizing/useSizingModeMenu';

type Trigger = 'label' | 'indicator';

type SizingMenu = ReturnType<typeof useSizingModeMenu>;

/** The parts of the row the hook reaches through its refs. */
type RowPart = 'menu' | 'labelTrigger' | 'indicatorTrigger';

const ALL_PARTS: readonly RowPart[] = ['menu', 'labelTrigger', 'indicatorTrigger'];

/** The text of the row's label trigger, by which a case finds its button. */
const LABEL_TRIGGER_TEXT = 'Units';

/** The text of the row's in-field indicator trigger, by which a case finds its button. */
const INDICATOR_TRIGGER_TEXT = 'Sizing mode';

/** Where a case expects focus: one of the row's triggers, or the menu option with that text. */
type FocusSite = 'labelTrigger' | 'indicatorTrigger' | { readonly option: string };

/** The marker the crash guard renders in place of the row when the hook's effect throws. */
const CRASH_MARKER = 'sizing-menu-effect-threw';

/** One option of the mode list: its text, and whether it is the checked or the disabled one. */
interface ModeOption {
  readonly label: string;
  readonly checked?: boolean;
  readonly disabled?: boolean;
}

/** The mode list as the row renders it: a disabled first option, then a checked third one. */
const MODE_OPTIONS: readonly ModeOption[] = [
  { label: 'Units', disabled: true },
  { label: 'Money' },
  { label: 'Equity', checked: true },
  { label: 'Risk' },
];

/** The mode list with nothing checked. */
const UNCHECKED_OPTIONS: readonly ModeOption[] = [
  { label: 'Units', disabled: true },
  { label: 'Money' },
  { label: 'Risk' },
];

/** The mode list whose checked option is disabled, so the checked query matches nothing. */
const CHECKED_DISABLED_OPTIONS: readonly ModeOption[] = [
  { label: 'Money', checked: true, disabled: true },
  { label: 'Equity' },
];

/** The mode list with no enabled option at all. */
const DISABLED_OPTIONS: readonly ModeOption[] = [
  { label: 'Units', checked: true, disabled: true },
  { label: 'Money', disabled: true },
];

/** Stands in for the row when the hook's effect throws, so a case can prove it never does. */
class EffectCrashCatcher extends Component<{ children: ReactNode }, { crashed: boolean }> {
  state: { crashed: boolean } = { crashed: false };

  static getDerivedStateFromError(): { crashed: boolean } {
    return { crashed: true };
  }

  render(): ReactNode {
    if (this.state.crashed) {
      return <p data-testid={CRASH_MARKER}>the sizing menu effect threw</p>;
    }
    return this.props.children;
  }
}

const EffectCrashGuard = ({ children }: { children: ReactNode }) => <EffectCrashCatcher>{children}</EffectCrashCatcher>;

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

interface SizingRowProps {
  /** The options the menu holds, in document order. */
  readonly modes: readonly ModeOption[];
  /** The parts of the row to render; a part left out keeps its ref null, as an unbound row does. */
  readonly parts: readonly RowPart[];
  /** Reports the hook result of the render that committed last, so a case can drive the row's actions. */
  readonly onMenu: (menu: SizingMenu) => void;
}

/** The Units row: the two triggers, the menu of sizing modes and the hook that binds them. */
function SizingRow({ modes, parts, onMenu }: SizingRowProps) {
  const { open, menuRef, labelTriggerRef, indicatorTriggerRef, toggleFrom, close } = useSizingModeMenu();
  useEffect(() => {
    onMenu({ open, menuRef, labelTriggerRef, indicatorTriggerRef, toggleFrom, close });
  });
  return (
    <div>
      {parts.includes('labelTrigger') && (
        <button ref={labelTriggerRef} type="button" onClick={() => toggleFrom('label')}>
          {LABEL_TRIGGER_TEXT}
        </button>
      )}
      {parts.includes('indicatorTrigger') && (
        <button ref={indicatorTriggerRef} type="button" onClick={() => toggleFrom('indicator')}>
          {INDICATOR_TRIGGER_TEXT}
        </button>
      )}
      {parts.includes('menu') && (
        <div ref={menuRef} role="menu">
          {modes.map((mode) => (
            <button
              key={mode.label}
              type="button"
              role="menuitemradio"
              aria-checked={mode.checked === true ? 'true' : undefined}
              disabled={mode.disabled === true}
            >
              {mode.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface RowOptions {
  /** The options the menu holds; an empty menu by default. */
  readonly modes?: readonly ModeOption[];
  /** The parts of the row to render; the whole row by default. */
  readonly parts?: readonly RowPart[];
}

interface MenuRig {
  /** The hook result of the render that committed last. */
  current(): SizingMenu;
  /** Presses one of the row's trigger buttons, the way a click on it does. */
  press(trigger: Trigger): void;
  /** Leaves the ticket, so the row and the hook unmount. */
  unmount(): void;
}

/** Mounts the row, and with it the hook, the way the ticket mounts it. */
function mountRow({ modes = [], parts = ALL_PARTS }: RowOptions = {}): MenuRig {
  const handed: { menu?: SizingMenu } = {};
  const view = render(
    <EffectCrashGuard>
      <SizingRow
        modes={modes}
        parts={parts}
        onMenu={(menu) => {
          handed.menu = menu;
        }}
      />
    </EffectCrashGuard>,
  );
  const current = (): SizingMenu => {
    if (handed.menu === undefined) {
      throw new Error('the sizing row has not handed out its menu');
    }
    return handed.menu;
  };
  return {
    current,
    press: (trigger) => {
      const button = trigger === 'label' ? current().labelTriggerRef.current : current().indicatorTriggerRef.current;
      if (button === null) {
        throw new Error(`the row renders no ${trigger} trigger to press`);
      }
      fireEvent.click(button);
    },
    unmount: () => {
      view.unmount();
    },
  };
}

/** The element a case expects focus on. */
function focusedElement(site: FocusSite): Element {
  if (site === 'labelTrigger') {
    return screen.getByRole('button', { name: LABEL_TRIGGER_TEXT });
  }
  if (site === 'indicatorTrigger') {
    return screen.getByRole('button', { name: INDICATOR_TRIGGER_TEXT });
  }
  return screen.getByRole('menuitemradio', { name: site.option });
}

/** Asserts the hook's effect never threw: the guard would have replaced the row with its marker. */
function expectNoCrash(): void {
  expect(screen.queryByTestId(CRASH_MARKER)).toBeNull();
}

/** Closes the menu through the hook's own close action, then checks the menu reads closed. */
function closeMenuAndExpectClosed(rig: MenuRig): void {
  act(() => {
    rig.current().close();
  });
  expect(rig.current().open).toBe(false);
}

type PressTarget = 'outside' | 'menu' | 'menuOption' | 'labelTrigger' | 'indicatorTrigger';

/** The element a press lands on: a paragraph beside the row for `outside`, else part of the row. */
function pressElement(target: PressTarget): Element {
  if (target === 'outside') {
    const outside = document.createElement('p');
    outside.textContent = 'Positions';
    document.body.append(outside);
    return outside;
  }
  if (target === 'menu') {
    return screen.getByRole('menu');
  }
  if (target === 'menuOption') {
    return screen.getByRole('menuitemradio', { name: 'Equity' });
  }
  return focusedElement(target);
}

test('the menu starts closed and hands its refs and actions to the row', () => {
  const rig = mountRow();

  expect(rig.current().open).toBe(false);
  expect(rig.current().menuRef.current).toBe(screen.getByRole('menu'));
  expect(rig.current().labelTriggerRef.current).toBe(focusedElement('labelTrigger'));
  expect(rig.current().indicatorTriggerRef.current).toBe(focusedElement('indicatorTrigger'));
  expect(typeof rig.current().toggleFrom).toBe('function');
  expect(typeof rig.current().close).toBe('function');
});

test('a closed row installs nothing, so Escape and a press outside leave the page alone', () => {
  const rig = mountRow({ modes: MODE_OPTIONS });
  expect(document.activeElement).toBe(document.body);

  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.mouseDown(document.body);

  expect(rig.current().open).toBe(false);
  expect(document.activeElement).toBe(document.body);
});

const TRIGGERS: readonly Trigger[] = ['label', 'indicator'];

for (const trigger of TRIGGERS) {
  test(`the ${trigger} trigger opens the menu and its second press closes it again`, () => {
    const rig = mountRow({ modes: MODE_OPTIONS });

    rig.press(trigger);
    expect(rig.current().open).toBe(true);

    rig.press(trigger);
    expect(rig.current().open).toBe(false);
  });
}

interface FocusCase {
  readonly name: string;
  readonly modes: readonly ModeOption[];
  /** Where focus must land, or nothing when no option may take it. */
  readonly focused?: FocusSite;
}

const FOCUS_CASES: readonly FocusCase[] = [
  {
    name: 'the checked option, which is not the first enabled one',
    modes: MODE_OPTIONS,
    focused: { option: 'Equity' },
  },
  {
    name: 'the first enabled option when nothing is checked',
    modes: UNCHECKED_OPTIONS,
    focused: { option: 'Money' },
  },
  {
    name: 'the first enabled option when the checked one is disabled',
    modes: CHECKED_DISABLED_OPTIONS,
    focused: { option: 'Equity' },
  },
  { name: 'nothing at all when every option is disabled', modes: DISABLED_OPTIONS },
];

for (const focusCase of FOCUS_CASES) {
  test(`opening the menu moves focus to ${focusCase.name}`, () => {
    const rig = mountRow({ modes: focusCase.modes });
    expect(document.activeElement).toBe(document.body);

    rig.press('label');

    expectNoCrash();
    const expected = focusCase.focused === undefined ? document.body : focusedElement(focusCase.focused);
    expect(document.activeElement).toBe(expected);
  });
}

interface CloseCase {
  readonly name: string;
  readonly trigger: Trigger;
  readonly focused: FocusSite;
}

const CLOSE_CASES: readonly CloseCase[] = [
  { name: 'the label trigger it opened from', trigger: 'label', focused: 'labelTrigger' },
  { name: 'the indicator trigger it opened from', trigger: 'indicator', focused: 'indicatorTrigger' },
];

for (const closeCase of CLOSE_CASES) {
  test(`closing the menu returns focus to ${closeCase.name}`, () => {
    const rig = mountRow({ modes: MODE_OPTIONS });
    rig.press(closeCase.trigger);
    expect(rig.current().open).toBe(true);

    closeMenuAndExpectClosed(rig);
    expect(document.activeElement).toBe(focusedElement(closeCase.focused));
  });
}

test('closing the menu whose trigger element is gone still closes it', () => {
  const rig = mountRow({ parts: ['menu', 'indicatorTrigger'] });
  act(() => {
    rig.current().toggleFrom('label');
  });
  expect(rig.current().open).toBe(true);

  closeMenuAndExpectClosed(rig);
});

interface PressCase {
  readonly name: string;
  readonly target: PressTarget;
  readonly openAfter: boolean;
}

const PRESS_CASES: readonly PressCase[] = [
  { name: 'a press outside the menu and its triggers closes the menu', target: 'outside', openAfter: false },
  { name: 'a press on the menu itself leaves the menu open', target: 'menu', openAfter: true },
  { name: 'a press on one of its options leaves the menu open', target: 'menuOption', openAfter: true },
  { name: 'a press on the label trigger leaves the menu open', target: 'labelTrigger', openAfter: true },
  { name: 'a press on the indicator trigger leaves the menu open', target: 'indicatorTrigger', openAfter: true },
];

for (const pressCase of PRESS_CASES) {
  test(pressCase.name, () => {
    const rig = mountRow({ modes: MODE_OPTIONS });
    rig.press('label');
    expect(rig.current().open).toBe(true);

    fireEvent.mouseDown(pressElement(pressCase.target));

    expect(rig.current().open).toBe(pressCase.openAfter);
  });
}

interface KeyCase {
  readonly name: string;
  readonly key: string;
  readonly openAfter: boolean;
  readonly focused: FocusSite;
}

const KEY_CASES: readonly KeyCase[] = [
  {
    name: 'Escape closes the menu and returns focus to the trigger it opened from',
    key: 'Escape',
    openAfter: false,
    focused: 'labelTrigger',
  },
  {
    name: 'Enter leaves the menu open with focus on the option it gave it to',
    key: 'Enter',
    openAfter: true,
    focused: { option: 'Equity' },
  },
  {
    name: 'Esc, which is not Escape, leaves the menu open',
    key: 'Esc',
    openAfter: true,
    focused: { option: 'Equity' },
  },
  {
    name: 'an empty key leaves the menu open',
    key: '',
    openAfter: true,
    focused: { option: 'Equity' },
  },
];

for (const keyCase of KEY_CASES) {
  test(keyCase.name, () => {
    const rig = mountRow({ modes: MODE_OPTIONS });
    rig.press('label');
    expect(document.activeElement).toBe(focusedElement({ option: 'Equity' }));

    fireEvent.keyDown(document, { key: keyCase.key });

    expect(rig.current().open).toBe(keyCase.openAfter);
    expect(document.activeElement).toBe(focusedElement(keyCase.focused));
  });
}

test('Escape on the open menu is marked as handled', () => {
  const rig = mountRow({ modes: MODE_OPTIONS });
  rig.press('label');
  const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });

  act(() => {
    document.dispatchEvent(escape);
  });

  expect(escape.defaultPrevented).toBe(true);
});

interface RemovalCase {
  readonly name: string;
  /** How the case ends the effect run that installed the listeners. */
  readonly end: (rig: MenuRig) => void;
}

const REMOVAL_CASES: readonly RemovalCase[] = [
  {
    name: 'closing the menu',
    end: (rig) => {
      act(() => {
        rig.current().close();
      });
    },
  },
  { name: 'unmounting the open menu', end: (rig) => rig.unmount() },
];

for (const removal of REMOVAL_CASES) {
  test(`${removal.name} removes the two document listeners it installed, in the order it added them`, () => {
    const rig = mountRow({ modes: MODE_OPTIONS });
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');

    rig.press('label');
    const installed = added.mock.calls.slice();

    removal.end(rig);

    expect(installed.map((call) => call[0])).toEqual(['mousedown', 'keydown']);
    expect(removed.mock.calls.map((call) => call[0])).toEqual(['mousedown', 'keydown']);
    for (const [index, call] of installed.entries()) {
      expect(removed.mock.calls[index][1]).toBe(call[1]);
    }
  });
}

test('opening a row whose menu element is gone focuses nothing and throws nothing', () => {
  const rig = mountRow({ parts: ['labelTrigger', 'indicatorTrigger'] });

  rig.press('label');

  expectNoCrash();
  expect(rig.current().open).toBe(true);
  expect(document.activeElement).toBe(document.body);
});

interface MissingPartCase {
  readonly name: string;
  readonly parts: readonly RowPart[];
  /** The trigger the case presses, which the row must render to have a button for it. */
  readonly trigger: Trigger;
}

const MISSING_PART_CASES: readonly MissingPartCase[] = [
  { name: 'menu element', parts: ['labelTrigger', 'indicatorTrigger'], trigger: 'label' },
  { name: 'label trigger', parts: ['menu', 'indicatorTrigger'], trigger: 'indicator' },
  { name: 'indicator trigger', parts: ['menu', 'labelTrigger'], trigger: 'label' },
];

for (const missing of MISSING_PART_CASES) {
  test(`an open menu whose row has no ${missing.name} still closes on a press outside it`, () => {
    const rig = mountRow({ parts: missing.parts });
    rig.press(missing.trigger);
    expect(rig.current().open).toBe(true);

    fireEvent.mouseDown(document.body);

    expect(rig.current().open).toBe(false);
  });
}
