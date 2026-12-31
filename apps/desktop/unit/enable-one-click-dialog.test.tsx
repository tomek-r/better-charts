// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { EnableOneClickDialog } from '../src/features/execution/EnableOneClickDialog';
import { reducedMotionMatchMedia, restoreWindowMatchMedia, setWindowMatchMedia } from './helpers/reducedMotionWindow';

const TITLE = 'Enable one-click trading?';
const CONFIRM_LABEL = 'Enable';

/** The consequence the dialog states first: what leaves at once, with nothing to review beforehand. */
const CONSEQUENCE =
  'Orders, position closes, partial closes, and reversals will be sent immediately, ' +
  'without a confirmation step or any chance to review them first.';

/** The safeguards it states next, and the way back out of one-click trading. */
const SAFEGUARDS =
  'MT5 OrderCheck still runs before every order and the trading safety gates stay active. ' +
  'You can turn one-click trading off again at any time.';

const BACKDROP = 'modal-dialog-backdrop';
const BACKDROP_CLOSING = 'modal-dialog-backdrop is-closing';

/** What the page answered before a test stubbed the query list; jsdom answers no media query at all. */
const originalMatchMedia: typeof window.matchMedia | undefined = window.matchMedia;

beforeEach(() => {
  setWindowMatchMedia(reducedMotionMatchMedia);
});

afterEach(() => {
  cleanup();
  restoreWindowMatchMedia(originalMatchMedia);
});

type OwnerCall = 'confirm' | 'cancel';

interface DialogOwner {
  /** The callbacks the dialog ran, in the order it ran them. */
  readonly calls: OwnerCall[];
}

/** Renders the dialog on an owner that records which of its two commands the dialog ran. */
function renderDialog(): DialogOwner {
  const calls: OwnerCall[] = [];
  render(
    <EnableOneClickDialog
      onConfirm={() => {
        calls.push('confirm');
      }}
      onCancel={() => {
        calls.push('cancel');
      }}
    />,
  );
  return { calls };
}

/** The class of the backdrop the dialog stands in: it gains `is-closing` while the exit plays. */
function backdropClass(): string | undefined {
  return screen.getByRole('dialog').parentElement?.className;
}

/** The footer pair: Cancel is the outlined one, the confirm label is the filled accent. */
const ACTIONS: readonly { readonly label: string; readonly className: string }[] = [
  { label: 'Cancel', className: 'modal-dialog-button secondary' },
  { label: CONFIRM_LABEL, className: 'modal-dialog-button primary' },
];

/** The controls that close the dialog without ever running the confirm callback. */
const DISMISSALS: readonly { readonly name: string; readonly button: string }[] = [
  { name: 'the Cancel button', button: 'Cancel' },
  { name: 'the header close button', button: 'Close confirmation' },
];

test('the dialog states the consequence of one-click trading and the safeguards that stay', () => {
  renderDialog();

  expect(screen.getByRole('heading').textContent).toBe(TITLE);
  const paragraphs = Array.from(screen.getByRole('dialog').querySelectorAll('p'), (p) => p.textContent);
  expect(paragraphs).toEqual([CONSEQUENCE, SAFEGUARDS]);
});

test('the dialog pairs an outlined Cancel with the accent Enable control', () => {
  renderDialog();

  for (const action of ACTIONS) {
    expect(screen.getByRole('button', { name: action.label }).className, action.label).toBe(action.className);
  }
});

test('enabling runs the confirm callback first and then lets the dialog leave', () => {
  const owner = renderDialog();
  expect(backdropClass()).toBe(BACKDROP);

  fireEvent.click(screen.getByRole('button', { name: CONFIRM_LABEL }));

  expect(owner.calls).toEqual(['confirm', 'cancel']);
  expect(backdropClass()).toBe(BACKDROP_CLOSING);
});

for (const dismissal of DISMISSALS) {
  test(`${dismissal.name} closes the dialog without enabling one-click trading`, () => {
    const owner = renderDialog();
    expect(backdropClass()).toBe(BACKDROP);

    fireEvent.click(screen.getByRole('button', { name: dismissal.button }));

    expect(owner.calls).toEqual(['cancel']);
    expect(backdropClass()).toBe(BACKDROP_CLOSING);
  });
}

test('Escape closes the dialog through the same exit as its buttons, without enabling one-click trading', () => {
  const owner = renderDialog();

  fireEvent.keyDown(window, { key: 'Escape' });

  expect(owner.calls).toEqual(['cancel']);
  expect(backdropClass()).toBe(BACKDROP_CLOSING);
});
