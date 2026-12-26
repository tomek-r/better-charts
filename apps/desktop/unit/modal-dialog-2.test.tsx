// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { ModalDialog } from '../src/shared/ui/dialog/ModalDialog';

/** Where one key lands: on a control inside the panel, or on the page behind it. */
type KeyTarget = 'control' | 'behind';

/** One key press: its name, its target, the key, then whether it is stopped, cancelled and dismisses the dialog. */
type KeyCase = readonly [
  name: string,
  target: KeyTarget,
  key: string,
  stopped: boolean,
  prevented: boolean,
  dismissed: boolean,
];

const KEY_CASES: readonly KeyCase[] = [
  ['Escape on a control cancels the key and dismisses', 'control', 'Escape', true, true, true],
  ['a letter typed in a control is left to the control', 'control', 'a', false, false, false],
  ['a letter on the page behind the panel is stopped', 'behind', 'a', true, false, false],
  ['a key with no name is left alone', 'control', '', false, false, false],
];

/** One Tab press: its name, the control holding focus, whether Shift is held, and the control focused after. */
type TabCase = readonly [name: string, from: string | null, shift: boolean, to: string];

/** `from` is null when the panel itself holds focus, which is not one of the controls the cycle walks. */
const TAB_CASES: readonly TabCase[] = [
  ['Tab on the first control moves focus to the second', 'First', false, 'Second'],
  ['Shift+Tab on the first control wraps to the last', 'First', true, 'Third'],
  ['Tab on the second control moves focus to the third', 'Second', false, 'Third'],
  ['Shift+Tab on the panel itself lands on the last', null, true, 'Third'],
];

interface DialogRig {
  /** How many times the dialog asked its owner to dismiss. */
  readonly dismissals: { count: number };
  /** How many keys a window listener, added after the dialog's own, still heard. */
  readonly leaked: { count: number };
  readonly panel: HTMLElement;
  /** The button inside the panel carrying this text. */
  control(name: string): HTMLElement;
  focus(element: HTMLElement): void;
  /** Presses one key on `target` and hands back the event, so a case can read whether it was cancelled. */
  press(target: HTMLElement, key: string, shiftKey?: boolean): KeyboardEvent;
}

/** The window listeners the cases added; each case takes its own down again. */
const detachers: (() => void)[] = [];

afterEach(() => {
  cleanup();
  for (const detach of detachers.splice(0)) {
    detach();
  }
});

/**
 * Mounts a dialog with one button behind it, so a case can press a key outside the panel too. The extra window
 * listener is the page's own: it hears a key only when the dialog lets that key travel past it.
 */
function renderDialog(children: ReactNode): DialogRig {
  const dismissals = { count: 0 };
  const leaked = { count: 0 };
  const dismiss = () => {
    dismissals.count += 1;
  };
  render(
    <>
      <button type="button">Behind</button>
      <ModalDialog title="Confirm" onDismiss={dismiss}>
        {children}
      </ModalDialog>
    </>,
  );
  const onKey = () => {
    leaked.count += 1;
  };
  window.addEventListener('keydown', onKey, true);
  detachers.push(() => window.removeEventListener('keydown', onKey, true));
  return {
    dismissals,
    leaked,
    panel: screen.getByRole('dialog'),
    control: (name) => screen.getByRole('button', { name }),
    focus: (element) => {
      act(() => {
        element.focus();
      });
    },
    press: (target, key, shiftKey = false) => {
      const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
      fireEvent(target, event);
      return event;
    },
  };
}

/** A dialog holding three controls, so a Tab case can tell every step of the cycle apart. */
function renderCycle(): DialogRig {
  return renderDialog(
    <>
      <button type="button">First</button>
      <button type="button">Second</button>
      <button type="button">Third</button>
    </>,
  );
}

for (const [name, target, key, stopped, prevented, dismissed] of KEY_CASES) {
  test(name, () => {
    const rig = renderDialog(<button type="button">Only</button>);
    const control = rig.control('Only');
    const behind = rig.control('Behind');
    rig.focus(target === 'behind' ? behind : control);
    const pressOn = target === 'behind' ? behind : control;

    const event = rig.press(pressOn, key);

    expect(rig.leaked.count, 'keys a later listener still heard').toBe(stopped ? 0 : 1);
    expect(event.defaultPrevented).toBe(prevented);
    expect(rig.dismissals.count).toBe(dismissed ? 1 : 0);
    expect(document.activeElement).toBe(target === 'behind' ? behind : control);
  });
}

for (const [name, from, shift, to] of TAB_CASES) {
  test(name, () => {
    const rig = renderCycle();
    const origin = from === null ? rig.panel : rig.control(from);
    rig.focus(origin);

    const event = rig.press(origin, 'Tab', shift);

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(rig.control(to));
  });
}

test('Tab in a panel with nothing focusable focuses the panel itself', () => {
  const rig = renderDialog(<p>Nothing to focus here</p>);
  const behind = rig.control('Behind');
  rig.focus(behind);

  const event = rig.press(behind, 'Tab');

  expect(event.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(rig.panel);
});
