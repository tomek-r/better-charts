// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';
import { SelectList } from '../src/shared/ui/select/SelectList';
import type { SelectOption } from '../src/shared/ui/select/selectOption';

/** Market is the chosen choice; Blocked is closed, so the highlight steps over it. */
const OPTIONS: readonly SelectOption[] = [
  { value: 'market', label: 'Market' },
  { value: 'limit', label: 'Limit' },
  { value: 'blocked', label: 'Blocked', disabled: true },
  { value: 'buy', label: 'Buy' },
];

/** jsdom has no layout and never resizes anything, so the observer the placement effect creates is inert. */
class InertResizeObserver {
  observe(): void {
    // A page that never resizes reports no size change for the list to re-place itself for.
  }

  disconnect(): void {
    // The placement effect disconnects on unmount, and jsdom holds nothing to release.
  }
}

// jsdom leaves scrollIntoView undefined; the list scrolls the highlighted choice into view on every move.
Element.prototype.scrollIntoView = () => {
  // There is no layout to scroll, so only the call itself has to exist.
};

interface AnchoredListProps {
  readonly onChoose: (value: string) => void;
  readonly onClose: (returnFocus: boolean) => void;
}

/** The list and the button that opened it, against which the list is placed. */
function AnchoredList({ onChoose, onClose }: AnchoredListProps) {
  const anchorRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button id="order-kind-button" ref={anchorRef} type="button">
        Order kind
      </button>
      <SelectList
        id="order-kind-list"
        buttonId="order-kind-button"
        options={OPTIONS}
        value="market"
        anchorRef={anchorRef}
        onChoose={onChoose}
        onClose={onClose}
      />
    </>
  );
}

interface ListRig {
  readonly onChoose: Mock<(value: string) => void>;
  readonly onClose: Mock<(returnFocus: boolean) => void>;
  /** The label of the choice the list highlights. */
  activeLabel(): string | null;
  /** Presses a key on the list; false when the list prevented the key's default action. */
  keyDown(init: KeyboardEventInit): boolean;
  /** Releases a key over the list. */
  keyUp(init: KeyboardEventInit): void;
}

function renderList(): ListRig {
  const onChoose = vi.fn<(value: string) => void>();
  const onClose = vi.fn<(returnFocus: boolean) => void>();
  render(<AnchoredList onChoose={onChoose} onClose={onClose} />);
  const list = screen.getByRole('listbox');
  return {
    onChoose,
    onClose,
    activeLabel: () => list.querySelector('li[data-active="true"] span')?.textContent ?? null,
    keyDown: (init) => fireEvent.keyDown(list, init),
    keyUp: (init) => {
      fireEvent.keyUp(list, init);
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', InertResizeObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('an arrow moves the highlight to the next open choice and prevents the key default', () => {
  const rig = renderList();
  expect(rig.activeLabel()).toBe('Market');

  expect(rig.keyDown({ key: 'ArrowDown' })).toBe(false);

  expect(rig.activeLabel()).toBe('Limit');
});

test('Enter chooses the highlighted choice and prevents the key default', () => {
  const rig = renderList();

  expect(rig.keyDown({ key: 'Enter' })).toBe(false);

  expect(rig.onChoose.mock.calls).toEqual([['market']]);
});

test('space prevents its default on the way down and chooses the highlighted choice on the way up', () => {
  const rig = renderList();

  expect(rig.keyDown({ key: ' ' })).toBe(false);
  expect(rig.onChoose).not.toHaveBeenCalled();

  rig.keyUp({ key: ' ' });

  expect(rig.onChoose.mock.calls).toEqual([['market']]);
});

test('Escape closes the list, asking for the focus back, and prevents the key default', () => {
  const rig = renderList();

  expect(rig.keyDown({ key: 'Escape' })).toBe(false);

  expect(rig.onClose.mock.calls).toEqual([[true]]);
});

test('Tab closes the list, asking for the focus back, and leaves the key its default', () => {
  const rig = renderList();

  expect(rig.keyDown({ key: 'Tab' })).toBe(true);

  expect(rig.onClose.mock.calls).toEqual([[true]]);
});

interface TypeaheadCase {
  readonly name: string;
  readonly init: KeyboardEventInit;
  /** The label of the choice the list highlights after the key. */
  readonly active: string;
}

/** One key pressed while Market is highlighted, and the choice the list then highlights. */
const TYPEAHEAD_CASES: readonly TypeaheadCase[] = [
  { name: 'a plain letter', init: { key: 'b' }, active: 'Buy' },
  { name: 'a letter held with Ctrl', init: { key: 'b', ctrlKey: true }, active: 'Market' },
  { name: 'a letter held with Meta', init: { key: 'b', metaKey: true }, active: 'Market' },
  { name: 'a letter held with Alt', init: { key: 'b', altKey: true }, active: 'Market' },
  { name: 'a key spelling a label in full', init: { key: 'Buy' }, active: 'Market' },
];

for (const typed of TYPEAHEAD_CASES) {
  test(`typing ${typed.name} highlights ${typed.active}`, () => {
    const rig = renderList();

    rig.keyDown(typed.init);

    expect(rig.activeLabel()).toBe(typed.active);
  });
}
