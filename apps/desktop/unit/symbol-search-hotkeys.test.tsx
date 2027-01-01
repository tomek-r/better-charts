// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useSymbolSearchHotkeys } from '../src/features/symbol-search/useSymbolSearchHotkeys';

interface KKeyCase {
  readonly name: string;
  readonly init: KeyboardEventInit;
  readonly opens: boolean;
}

const K_KEY_CASES: readonly KKeyCase[] = [
  {
    name: 'Ctrl+K opens the search over the active chart and is prevented',
    init: { key: 'k', ctrlKey: true },
    opens: true,
  },
  {
    name: 'Meta+K opens the search over the active chart and is prevented',
    init: { key: 'k', metaKey: true },
    opens: true,
  },
  {
    name: 'a plain k does not open the search and is not prevented',
    init: { key: 'k' },
    opens: false,
  },
];

function mountHotkeys(searchOpen: boolean) {
  const requestClose = vi.fn();
  const openSearch = vi.fn();
  const view = renderHook(({ open }: { open: boolean }) => useSymbolSearchHotkeys(open, requestClose, openSearch), {
    initialProps: { open: searchOpen },
  });
  return { requestClose, openSearch, view };
}

function pressKey(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  document.dispatchEvent(event);
  return event;
}

function appendElement(configure: (element: HTMLElement) => void): void {
  const element = document.createElement('div');
  configure(element);
  document.body.append(element);
}

function expectHotkeysIdle(rig: ReturnType<typeof mountHotkeys>, events: readonly KeyboardEvent[]): void {
  for (const event of events) {
    expect(event.defaultPrevented).toBe(false);
  }
  expect(rig.requestClose).not.toHaveBeenCalled();
  expect(rig.openSearch).not.toHaveBeenCalled();
}

/** Asserts that the press asked for the close and was prevented. */
function expectCloseRequested(rig: ReturnType<typeof mountHotkeys>, event: KeyboardEvent): void {
  expect(rig.requestClose).toHaveBeenCalledTimes(1);
  expect(event.defaultPrevented).toBe(true);
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

test('Escape while the search is open requests the close and is prevented', () => {
  const rig = mountHotkeys(true);

  expectCloseRequested(rig, pressKey({ key: 'Escape' }));
});

test('Escape while the search is closed neither closes nor is prevented', () => {
  const rig = mountHotkeys(false);

  expectHotkeysIdle(rig, [pressKey({ key: 'Escape' })]);
});

test('opening the search after the first render makes Escape work', () => {
  const rig = mountHotkeys(false);
  const beforeOpen = pressKey({ key: 'Escape' });
  expectHotkeysIdle(rig, [beforeOpen]);

  rig.view.rerender({ open: true });

  expectCloseRequested(rig, pressKey({ key: 'Escape' }));
});

for (const keyCase of K_KEY_CASES) {
  test(keyCase.name, () => {
    const rig = mountHotkeys(false);

    const event = pressKey(keyCase.init);

    expect(event.defaultPrevented).toBe(keyCase.opens);
    if (keyCase.opens) {
      expect(rig.openSearch).toHaveBeenCalledTimes(1);
      expect(rig.openSearch).toHaveBeenCalledWith('activeChart');
      return;
    }
    expect(rig.openSearch).not.toHaveBeenCalled();
  });
}

test('an open modal dialog blocks Escape and Ctrl+K', () => {
  const rig = mountHotkeys(true);
  appendElement((modal) => modal.setAttribute('data-modal-dialog', ''));

  const events = [pressKey({ key: 'Escape' }), pressKey({ key: 'k', ctrlKey: true })];

  expectHotkeysIdle(rig, events);
});

test('an open tool flyout owns Escape', () => {
  const rig = mountHotkeys(true);
  appendElement((flyout) => {
    flyout.className = 'tool-flyout';
  });

  expectHotkeysIdle(rig, [pressKey({ key: 'Escape' })]);
});

test('after unmount the search hotkeys do nothing', () => {
  const rig = mountHotkeys(true);
  rig.view.unmount();

  const events = [pressKey({ key: 'Escape' }), pressKey({ key: 'k', metaKey: true })];

  expectHotkeysIdle(rig, events);
});
