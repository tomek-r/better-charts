// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { hostCallbacksOf, MENU_NAME, partialCloseButtonOf, type HostCallbacks } from './helpers/partialCloseButtonHost';

interface ButtonRig extends HostCallbacks {
  /** Re-renders the button under another host class, the way its row does while the menu is open. */
  rerenderHost(className: string): void;
}

/** Mounts the trigger with a spy behind each host callback. */
function renderButton(): ButtonRig {
  const host = hostCallbacksOf();
  const view = render(partialCloseButtonOf(host, false, 'chip-button'));
  return { ...host, rerenderHost: (className) => view.rerender(partialCloseButtonOf(host, false, className)) };
}

/** The trigger, as the user finds it. */
function menuTrigger(): HTMLElement {
  return screen.getByRole('button', { name: MENU_NAME });
}

/** How many of one spy's document registrations belong to the two dismissal hooks. */
function dismissalRegistrations(types: readonly string[]): number {
  return types.filter((type) => type === 'keydown' || type === 'pointerdown').length;
}

/** One state the menu is in when its host re-renders, with the listeners that state adds and drops. */
interface HostRerenderCase {
  readonly name: string;
  readonly opened: boolean;
  readonly registered: number;
  readonly unregistered: number;
}

/** The menu states a host re-render can land on. */
const HOST_RERENDER_CASES: readonly HostRerenderCase[] = [
  { name: 'a closed menu', opened: false, registered: 1, unregistered: 0 },
  { name: 'an open menu', opened: true, registered: 3, unregistered: 1 },
];

/** The two ways the anchor dismisses an open menu without the user choosing an item. */
const DISMISSALS: readonly { readonly name: string; readonly dismiss: () => void }[] = [
  { name: 'Escape', dismiss: () => fireEvent.keyDown(document.body, { key: 'Escape' }) },
  { name: 'a pointer press outside the anchor', dismiss: () => fireEvent.pointerDown(document.body) },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

for (const hostCase of HOST_RERENDER_CASES) {
  test(`a host re-render with ${hostCase.name} keeps its dismissal listeners subscribed`, () => {
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    const rig = renderButton();
    if (hostCase.opened) {
      fireEvent.click(menuTrigger());
    }

    rig.rerenderHost('row-button');

    expect(dismissalRegistrations(added.mock.calls.map(([type]) => type))).toBe(hostCase.registered);
    // Opening swaps the inert pointer handler for the close callback, the one switch that unsubscribes.
    expect(dismissalRegistrations(removed.mock.calls.map(([type]) => type))).toBe(hostCase.unregistered);
  });
}

test('a closed menu registers no Escape listener on document', () => {
  const added = vi.spyOn(document, 'addEventListener');
  renderButton();

  const keydownRegistrations = added.mock.calls.filter(([type]) => type === 'keydown');
  expect(keydownRegistrations).toHaveLength(0);
});

for (const dismissal of DISMISSALS) {
  test(`${dismissal.name} closes the open menu through the button's own close callback`, () => {
    renderButton();
    fireEvent.click(menuTrigger());
    expect(screen.queryByRole('menu')).not.toBeNull();

    dismissal.dismiss();

    expect(menuTrigger().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('menu')).toBeNull();
  });
}
