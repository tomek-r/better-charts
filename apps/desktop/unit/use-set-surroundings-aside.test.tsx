// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, test } from 'vitest';
import { ModalDialog } from '../src/shared/ui/dialog/ModalDialog';
import { SET_ASIDE_ATTRIBUTE, useSetSurroundingsAside } from '../src/shared/ui/dialog/useSetSurroundingsAside';

/** The selector that keeps the update screen and the titlebar out of the set-aside. */
const KEPT_SELECTOR = '.bridge-screen, .chart-tab-bar';

afterEach(cleanup);

/** A sibling on every level around the element, with the kept ones and one another owner already set aside. */
function SurroundingsHarness({ active }: { active: boolean }) {
  const subject = useRef<HTMLDivElement>(null);
  useSetSurroundingsAside(subject, active, KEPT_SELECTOR);
  return (
    <div data-testid="grandparent">
      <div data-testid="outer">
        <div data-testid="parent">
          <div data-testid="sibling-before" />
          <div ref={subject} data-testid="subject" />
          <div data-testid="sibling-after" />
          <div className="chart-tab-bar" data-testid="kept-sibling" />
          <div data-set-aside="" data-testid="already-aside" />
        </div>
        <div data-testid="uncle" />
      </div>
      <div className="bridge-screen" data-testid="kept-uncle" />
    </div>
  );
}

/** Whether the element carries the set-aside marker. */
function isSetAside(testId: string): boolean {
  return screen.getByTestId(testId).hasAttribute(SET_ASIDE_ATTRIBUTE);
}

/** A sibling of the render container under `document.body`, the level a portalled dialog would stand on. */
function appendBodySibling(): HTMLDivElement {
  const sibling = document.createElement('div');
  sibling.setAttribute('data-testid', 'body-sibling');
  document.body.appendChild(sibling);
  return sibling;
}

test('the active set-aside marks every sibling on the way up, sparing kept ones and ancestors', () => {
  const bodySibling = appendBodySibling();
  try {
    render(<SurroundingsHarness active />);

    for (const testId of ['sibling-before', 'sibling-after', 'already-aside', 'uncle', 'body-sibling']) {
      expect(isSetAside(testId)).toBe(true);
    }
    for (const testId of ['subject', 'kept-sibling', 'kept-uncle', 'parent', 'outer', 'grandparent']) {
      expect(isSetAside(testId)).toBe(false);
    }
  } finally {
    bodySibling.remove();
  }
});

test('deactivating the set-aside restores the siblings it marked and leaves an already marked one alone', () => {
  const { rerender } = render(<SurroundingsHarness active />);

  rerender(<SurroundingsHarness active={false} />);

  for (const testId of ['sibling-before', 'sibling-after', 'uncle']) {
    expect(isSetAside(testId)).toBe(false);
  }
  expect(isSetAside('already-aside')).toBe(true);
});

test('unmounting the active set-aside restores the siblings it marked', () => {
  const bodySibling = appendBodySibling();
  try {
    const { unmount } = render(<SurroundingsHarness active />);
    expect(bodySibling.hasAttribute(SET_ASIDE_ATTRIBUTE)).toBe(true);

    unmount();

    expect(bodySibling.hasAttribute(SET_ASIDE_ATTRIBUTE)).toBe(false);
    expect(document.querySelector(`[${SET_ASIDE_ATTRIBUTE}]`)).toBeNull();
  } finally {
    bodySibling.remove();
  }
});

/** A modal whose panel stands inside a wrapper that another surface may set aside. */
function ModalHarness({ setAside, onDismiss }: { setAside: boolean; onDismiss: () => void }) {
  return (
    <div data-set-aside={setAside ? '' : undefined}>
      <ModalDialog title="Confirm" onDismiss={onDismiss}>
        <p>Body</p>
      </ModalDialog>
    </div>
  );
}

test('a dialog set aside ignores Escape and takes it again once the set-aside lifts', () => {
  let dismissals = 0;
  const onDismiss = () => {
    dismissals += 1;
  };
  const { rerender } = render(<ModalHarness setAside onDismiss={onDismiss} />);

  fireEvent.keyDown(window, { key: 'Escape' });
  expect(dismissals).toBe(0);

  rerender(<ModalHarness setAside={false} onDismiss={onDismiss} />);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(dismissals).toBe(1);
});
