// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useModalExit } from '../src/shared/ui/dialog/useModalExit';

/** A dialog owner of the simplest kind: one backdrop the exit plays on and one close command. */
function DialogOwner({ onClosed }: { readonly onClosed: () => void }) {
  const { backdropRef, closing, close } = useModalExit(onClosed);
  return (
    <div ref={backdropRef} data-testid="backdrop" data-closing={closing}>
      <button type="button" onClick={close}>
        Close
      </button>
    </div>
  );
}

/** The dialog's backdrop, the element both the ref and the exit animation name. */
function backdrop(): HTMLElement {
  return screen.getByTestId('backdrop');
}

beforeEach(() => {
  // jsdom ships no `matchMedia`, and the exit reads the page's motion preference from it.
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false }),
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'matchMedia');
});

test('a dialog nobody closed renders its backdrop without the closing look', () => {
  render(<DialogOwner onClosed={() => undefined} />);

  expect(backdrop().getAttribute('data-closing')).toBe('false');
});

test('the close command exits on the backdrop and runs onClosed when that backdrop animation ends', () => {
  const onClosed = vi.fn<() => void>();
  render(<DialogOwner onClosed={onClosed} />);

  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(backdrop().getAttribute('data-closing')).toBe('true');
  expect(onClosed).not.toHaveBeenCalled();

  fireEvent(backdrop(), new Event('animationend'));
  expect(onClosed).toHaveBeenCalledTimes(1);
});
