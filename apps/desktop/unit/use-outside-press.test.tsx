// @vitest-environment jsdom
import { cleanup, fireEvent, renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { afterEach, expect, test } from 'vitest';
import { useOutsidePress } from '../src/shared/ui/popup/useOutsidePress';

/** The page around an open popup: the popup, the control that opens it, and an element neither owns. */
interface PressScene {
  readonly popup: HTMLElement;
  readonly anchor: HTMLElement;
  readonly other: HTMLElement;
}

/** Attaches the three elements to the page, so a press on any of them travels through the document. */
function createScene(): PressScene {
  const popup = document.createElement('div');
  const anchor = document.createElement('button');
  const other = document.createElement('div');
  document.body.append(popup, anchor, other);
  return { popup, anchor, other };
}

/** The ref pair one render hands the hook. */
interface PressRefs {
  readonly popupRef: RefObject<HTMLElement | null>;
  readonly anchorRef: RefObject<HTMLElement | null>;
}

interface PressRig {
  /** How many presses the hook has reported as outside so far. */
  readonly reported: { count: number };
  /** Rerenders the hook with another ref pair, as a parent that rebuilt its refs would. */
  rerenderWith(refs: PressRefs): void;
  /** Closes the popup, unmounting the hook. */
  close(): void;
}

/** Mounts the hook on a counted callback, so a case reads the presses the hook reported. */
function renderPress(initialRefs: PressRefs): PressRig {
  const reported = { count: 0 };
  const hook = renderHook(
    (refs: PressRefs) =>
      useOutsidePress(refs.popupRef, refs.anchorRef, () => {
        reported.count += 1;
      }),
    { initialProps: initialRefs },
  );
  return { reported, rerenderWith: (refs) => hook.rerender(refs), close: () => hook.unmount() };
}

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

/** The presses a user makes while the popup is open, and whether each counts as a press outside it. */
const PRESS_CASES: readonly { name: string; target: keyof PressScene; outside: boolean }[] = [
  { name: 'the popup', target: 'popup', outside: false },
  { name: 'the control that opens the popup', target: 'anchor', outside: false },
  { name: 'an element neither of them owns', target: 'other', outside: true },
];

for (const pressCase of PRESS_CASES) {
  test(`a press on ${pressCase.name} ${pressCase.outside ? 'is' : 'is not'} reported as outside`, () => {
    const scene = createScene();
    const rig = renderPress({ popupRef: { current: scene.popup }, anchorRef: { current: scene.anchor } });

    fireEvent.pointerDown(scene[pressCase.target]);

    expect(rig.reported.count, pressCase.name).toBe(pressCase.outside ? 1 : 0);
  });
}

test('a ref pointing at no element leaves the judgement to the element that exists', () => {
  const scene = createScene();
  const rig = renderPress({ popupRef: { current: null }, anchorRef: { current: scene.anchor } });

  fireEvent.pointerDown(scene.other);
  expect(rig.reported.count, 'a press outside the anchor').toBe(1);
  fireEvent.pointerDown(scene.anchor);
  expect(rig.reported.count, 'a press on the anchor').toBe(1);
});

test('a press whose own handler stops the propagation still counts as outside', () => {
  const scene = createScene();
  const rig = renderPress({ popupRef: { current: scene.popup }, anchorRef: { current: scene.anchor } });
  scene.other.addEventListener('pointerdown', (event: Event): void => {
    event.stopPropagation();
  });

  fireEvent.pointerDown(scene.other);

  expect(rig.reported.count).toBe(1);
});

test('closing the popup stops the document from reporting later presses', () => {
  const scene = createScene();
  const rig = renderPress({ popupRef: { current: scene.popup }, anchorRef: { current: scene.anchor } });

  fireEvent.pointerDown(scene.other);
  expect(rig.reported.count, 'while the popup is open').toBe(1);
  rig.close();
  fireEvent.pointerDown(scene.other);
  expect(rig.reported.count, 'after it closed').toBe(1);
});

test('a ref pair handed to a later render judges the presses that follow it', () => {
  const scene = createScene();
  const rig = renderPress({ popupRef: { current: scene.popup }, anchorRef: { current: scene.anchor } });

  rig.rerenderWith({ popupRef: { current: scene.other }, anchorRef: { current: scene.anchor } });

  fireEvent.pointerDown(scene.other);
  expect(rig.reported.count, 'the popup the refs now name').toBe(0);
  fireEvent.pointerDown(scene.popup);
  expect(rig.reported.count, 'the element the refs left').toBe(1);
});
