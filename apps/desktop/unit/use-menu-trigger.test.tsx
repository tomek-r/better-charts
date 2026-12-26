// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { useMenuTrigger, type MenuTrigger } from '../src/shared/ui/popup/useMenuTrigger';

/** The trigger button: a disabled one opens nothing, and an absent one means the page shows no button. */
type ButtonState = 'enabled' | 'disabled' | 'absent';

interface TriggerRig {
  /** The button the ref points at, or null when the case renders none. */
  readonly button: HTMLButtonElement | null;
  /** The menu trigger of the render that committed last. */
  trigger(): MenuTrigger;
  /** Runs one of the trigger's actions inside act, the way a press or a keystroke does. */
  run(action: (trigger: MenuTrigger) => void): void;
}

/** The button on the page: jsdom moves the focus only to a button connected to the document. */
function pageButton(): HTMLButtonElement {
  const button = document.querySelector('button');
  if (button === null) {
    throw new Error('the page renders no trigger button');
  }
  return button;
}

/** Mounts the hook and, unless the case renders none, a button the hook's ref points at. */
function mountTrigger(buttonState: ButtonState = 'enabled'): TriggerRig {
  const hook = renderHook(() => useMenuTrigger());
  // The ref object keeps its identity across renders, so this button stays the one the trigger owns.
  const { triggerRef } = hook.result.current;
  if (buttonState !== 'absent') {
    render(<button type="button" ref={triggerRef} disabled={buttonState === 'disabled'} />);
  }
  return {
    button: buttonState === 'absent' ? null : pageButton(),
    trigger: () => hook.result.current,
    run: (action) => {
      act(() => {
        action(hook.result.current);
      });
    },
  };
}

afterEach(() => {
  // jsdom keeps the focus on a button the teardown detaches, so hand it back while it is still connected.
  const focused = document.activeElement;
  if (focused instanceof HTMLElement) {
    focused.blur();
  }
  cleanup();
});

test('a menu trigger starts shut and carries its open state, its button ref and its three actions', () => {
  const rig = mountTrigger();

  expect(Object.keys(rig.trigger()).sort()).toEqual(['close', 'dismiss', 'open', 'toggle', 'triggerRef']);
  expect(rig.trigger().open).toBe(false);
  expect(rig.trigger().triggerRef.current).toBe(rig.button);
});

test('toggle flips the menu open and shut again', () => {
  const rig = mountTrigger();

  rig.run((trigger) => trigger.toggle());
  expect(rig.trigger().open).toBe(true);

  rig.run((trigger) => trigger.toggle());
  expect(rig.trigger().open).toBe(false);
});

/** The buttons the ref can point at: a disabled button opens no menu, so toggle leaves the menu shut. */
const TOGGLE_CASES: readonly { name: string; button: ButtonState; opens: boolean }[] = [
  { name: 'an enabled button', button: 'enabled', opens: true },
  { name: 'a disabled button', button: 'disabled', opens: false },
  { name: 'no button at all', button: 'absent', opens: true },
];

for (const toggleCase of TOGGLE_CASES) {
  test(`toggle with ${toggleCase.name} ${toggleCase.opens ? 'opens' : 'does not open'} the menu`, () => {
    const rig = mountTrigger(toggleCase.button);

    rig.run((trigger) => trigger.toggle());

    expect(rig.trigger().open).toBe(toggleCase.opens);
  });
}

/** Where close leaves the focus: the button when the page shows one, the page itself when it shows none. */
const CLOSE_CASES: readonly { name: string; button: ButtonState }[] = [
  { name: 'the attached button', button: 'enabled' },
  { name: 'the page with no button', button: 'absent' },
];

for (const closeCase of CLOSE_CASES) {
  test(`close shuts the open menu and leaves the focus on ${closeCase.name}`, () => {
    const rig = mountTrigger(closeCase.button);
    rig.run((trigger) => trigger.toggle());
    expect(document.activeElement).toBe(document.body);

    rig.run((trigger) => trigger.close());

    expect(rig.trigger().open).toBe(false);
    expect(document.activeElement).toBe(rig.button ?? document.body);
  });
}

test('dismiss shuts the open menu', () => {
  const rig = mountTrigger();
  rig.run((trigger) => trigger.toggle());

  rig.run((trigger) => trigger.dismiss());

  expect(rig.trigger().open).toBe(false);
});
