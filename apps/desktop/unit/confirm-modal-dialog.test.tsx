// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ConfirmModalDialog } from '../src/features/execution/ConfirmModalDialog';

/** The title the caller shows above the consequence the dialog spells out. */
const TITLE = 'Close the open position?';
/** The consequence the caller spells out in the dialog body. */
const CONSEQUENCE = 'The market order leaves at the current price and nothing brings it back.';
/** The label the caller gives the button that sends the command. */
const CONFIRM_LABEL = 'Close position';
/** The label of the header's ×, which only leaves the dialog. */
const DISMISS_LABEL = 'Close confirmation';

/** One state of the `portal` prop: left out, off, or on. */
interface MountCase {
  readonly name: string;
  readonly portal: boolean | undefined;
  /** Whether the dialog mounts inside the caller's own subtree instead of `document.body`. */
  readonly inCaller: boolean;
}

/** Where the confirmation mounts: in the caller's subtree by default, portalled into `document.body` on ask. */
const MOUNT_CASES: readonly MountCase[] = [
  { name: 'left out', portal: undefined, inCaller: true },
  { name: 'off', portal: false, inCaller: true },
  { name: 'on', portal: true, inCaller: false },
];

/** The two ways out of the dialog that cancel it; neither may send the command. */
const CANCEL_CASES: readonly { readonly name: string; readonly label: string }[] = [
  { name: 'the Cancel button', label: 'Cancel' },
  { name: 'the × in the header', label: DISMISS_LABEL },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Installs the page's reduced-motion answer, which decides whether the exit animation plays or ends at once. */
function stubReducedMotion(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (): { readonly matches: boolean } => ({ matches: reduced }));
}

/** Renders the confirmation whose callbacks record `'confirm'` and `'cancel'` in the order the dialog ran them. */
function renderConfirmation(calls: string[], portal?: boolean) {
  return render(
    <ConfirmModalDialog
      title={TITLE}
      confirmLabel={CONFIRM_LABEL}
      onConfirm={() => {
        calls.push('confirm');
      }}
      onCancel={() => {
        calls.push('cancel');
      }}
      portal={portal}
    >
      {CONSEQUENCE}
    </ConfirmModalDialog>,
  );
}

/** The backdrop behind the dialog on screen: the element the exit animation plays on. */
function backdropOf(): HTMLElement {
  const backdrop = screen.getByRole('dialog').parentElement;
  if (backdrop === null) {
    throw new Error('the confirmation rendered without a backdrop');
  }
  return backdrop;
}

/**
 * Opens the confirmation under the given reduced-motion answer, presses its confirm button, and hands back what
 * the callbacks ran in order.
 */
function confirmWithReducedMotion(reduced: boolean): string[] {
  stubReducedMotion(reduced);
  const calls: string[] = [];
  renderConfirmation(calls);
  fireEvent.click(screen.getByRole('button', { name: CONFIRM_LABEL }));
  return calls;
}

for (const mountCase of MOUNT_CASES) {
  const where = mountCase.inCaller ? "inside the caller's subtree" : 'straight into document.body';
  test(`with the portal prop ${mountCase.name} the confirmation mounts ${where}`, () => {
    const calls: string[] = [];
    const { container } = renderConfirmation(calls, mountCase.portal);

    const panel = screen.getByRole('dialog');

    expect(document.body.contains(panel)).toBe(true);
    expect(container.contains(panel)).toBe(mountCase.inCaller);
    // Portalled, the caller's container stays empty: the backdrop is a child of `document.body` instead.
    expect(container.childElementCount).toBe(mountCase.inCaller ? 1 : 0);
  });
}

test('the confirmation shows its title, its consequence, both buttons and the × that only closes it', () => {
  const calls: string[] = [];
  renderConfirmation(calls);

  const panel = screen.getByRole('dialog');
  const heading = screen.getByRole('heading', { level: 2 });
  const cancelButton = screen.getByRole('button', { name: 'Cancel' });
  const confirmButton = screen.getByRole('button', { name: CONFIRM_LABEL });
  const dismissButton = screen.getByRole('button', { name: DISMISS_LABEL });

  expect(panel.getAttribute('data-size')).toBe('compact');
  expect(panel.getAttribute('aria-modal')).toBe('true');
  expect(panel.getAttribute('aria-labelledby')).toBe(heading.id);
  expect(heading.textContent).toBe(TITLE);
  expect(panel.textContent).toContain(CONSEQUENCE);
  expect(cancelButton.getAttribute('type')).toBe('button');
  expect(cancelButton.className).toBe('modal-dialog-button secondary');
  expect(cancelButton.textContent).toBe('Cancel');
  expect(confirmButton.getAttribute('type')).toBe('button');
  expect(confirmButton.className).toBe('modal-dialog-button primary');
  expect(confirmButton.textContent).toBe(CONFIRM_LABEL);
  expect(dismissButton.className).toBe('modal-dialog-close');
  expect(dismissButton.textContent).toBe('×');
  expect(backdropOf().className).toBe('modal-dialog-backdrop');
  // Nothing the dialog was not asked for has left yet.
  expect(calls).toStrictEqual([]);
});

test('confirming sends the command first and only then closes, which cancels once the exit is over', () => {
  const calls = confirmWithReducedMotion(true);

  expect(calls).toStrictEqual(['confirm', 'cancel']);
  expect(backdropOf().className).toBe('modal-dialog-backdrop is-closing');
});

test('without reduced motion the command leaves at the click and the cancel waits for the animation', () => {
  const calls = confirmWithReducedMotion(false);

  expect(calls).toStrictEqual(['confirm']);
  expect(backdropOf().className).toBe('modal-dialog-backdrop is-closing');

  fireEvent.animationEnd(backdropOf());

  expect(calls).toStrictEqual(['confirm', 'cancel']);
});

test('without reduced motion Escape plays the exit before the cancel lands', () => {
  stubReducedMotion(false);
  const calls: string[] = [];
  renderConfirmation(calls);

  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

  expect(backdropOf().className).toBe('modal-dialog-backdrop is-closing');
  expect(calls).toStrictEqual([]);

  fireEvent.animationEnd(backdropOf());

  expect(calls).toStrictEqual(['cancel']);
});

for (const cancelCase of CANCEL_CASES) {
  test(`${cancelCase.name} closes the dialog without sending the command`, () => {
    stubReducedMotion(true);
    const calls: string[] = [];
    renderConfirmation(calls);

    fireEvent.click(screen.getByRole('button', { name: cancelCase.label }));

    expect(calls).toStrictEqual(['cancel']);
    expect(backdropOf().className).toBe('modal-dialog-backdrop is-closing');
  });
}

test('unmounting the portalled confirmation takes its dialog out of the page and runs no callback', () => {
  const calls: string[] = [];
  const { unmount } = renderConfirmation(calls, true);

  expect(screen.queryByRole('dialog')).not.toBeNull();

  unmount();

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(calls).toStrictEqual([]);
});
