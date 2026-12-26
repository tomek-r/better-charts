// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef, type RefObject } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { ModalDialog } from '../src/shared/ui/dialog/ModalDialog';

/** A dismissal no case expects; a case watching dismissals hands the dialog its own recorder. */
const ignoreDismiss = () => undefined;

/** The note the footer cases show or leave out. */
const FOOTER_NOTE = 'Risk is not charged until the order fills';

afterEach(cleanup);

/** A button outside the dialog that holds focus, as the page's own opener does before the dialog opens. */
function attachedOpener(): HTMLButtonElement {
  const opener = document.createElement('button');
  document.body.append(opener);
  opener.focus();
  return opener;
}

interface DialogClassCase {
  readonly name: string;
  readonly layout?: 'compact' | 'scrollable';
  readonly closing?: boolean;
  readonly className?: string;
  readonly backdropClassName?: string;
  readonly bodyClassName?: string;
  readonly panel: string;
  readonly backdrop: string;
  /** The body fieldset's class, or null for a layout that renders the children bare. */
  readonly body: string | null;
}

/** What layout, exit animation and own classes put on the panel, the backdrop and the body. */
const DIALOG_CLASS_CASES: readonly DialogClassCase[] = [
  {
    name: 'a default compact dialog',
    panel: 'modal-dialog',
    backdrop: 'modal-dialog-backdrop',
    body: null,
  },
  {
    name: 'a scrollable dialog',
    layout: 'scrollable',
    panel: 'modal-dialog scrollable',
    backdrop: 'modal-dialog-backdrop scrollable',
    body: 'modal-dialog-body',
  },
  {
    name: 'a scrollable dialog wearing classes of its own',
    layout: 'scrollable',
    className: 'ticket-panel',
    backdropClassName: 'ticket-backdrop',
    bodyClassName: 'ticket-body',
    panel: 'modal-dialog scrollable ticket-panel',
    backdrop: 'modal-dialog-backdrop scrollable ticket-backdrop',
    body: 'modal-dialog-body ticket-body',
  },
  {
    name: 'a compact dialog playing its exit animation',
    closing: true,
    panel: 'modal-dialog',
    backdrop: 'modal-dialog-backdrop is-closing',
    body: null,
  },
];

for (const variant of DIALOG_CLASS_CASES) {
  test(`${variant.name} wears the classes its layout, animation and own classes ask for`, () => {
    const { container } = render(
      <ModalDialog
        title="Confirm order"
        onDismiss={ignoreDismiss}
        layout={variant.layout}
        closing={variant.closing}
        className={variant.className}
        backdropClassName={variant.backdropClassName}
        bodyClassName={variant.bodyClassName}
      >
        Confirm the order?
      </ModalDialog>,
    );
    const body = container.querySelector('fieldset');

    expect(screen.getByRole('dialog').className, 'panel').toBe(variant.panel);
    expect(container.firstElementChild?.className, 'backdrop').toBe(variant.backdrop);
    expect(body === null ? null : body.className, 'body').toBe(variant.body);
  });
}

interface FooterCase {
  readonly name: string;
  readonly hasActions: boolean;
  readonly hasNote: boolean;
}

/** The four footers a dialog can be asked for: nothing, one side, the other, and both. */
const FOOTER_CASES: readonly FooterCase[] = [
  { name: 'nothing', hasActions: false, hasNote: false },
  { name: 'actions alone', hasActions: true, hasNote: false },
  { name: 'a note alone', hasActions: false, hasNote: true },
  { name: 'actions beside a note', hasActions: true, hasNote: true },
];

for (const footer of FOOTER_CASES) {
  test(`a footer of ${footer.name} renders the bar and exactly what it was given`, () => {
    const { container } = render(
      <ModalDialog
        title="Confirm order"
        onDismiss={ignoreDismiss}
        actions={footer.hasActions ? <button type="button">Send order</button> : undefined}
        footerNote={footer.hasNote ? FOOTER_NOTE : undefined}
      >
        Confirm the order?
      </ModalDialog>,
    );

    expect(container.querySelector('.modal-dialog-footer') !== null, 'footer bar').toBe(
      footer.hasActions || footer.hasNote,
    );
    expect(screen.queryByRole('button', { name: 'Send order' }) !== null, 'action').toBe(footer.hasActions);
    expect(screen.queryByText(FOOTER_NOTE)?.className ?? null, 'note').toBe(
      footer.hasNote ? 'modal-dialog-footer-note' : null,
    );
  });
}

test('the panel stands out of the tab order while still being focusable', () => {
  render(
    <ModalDialog title="Confirm order" onDismiss={ignoreDismiss}>
      Confirm the order?
    </ModalDialog>,
  );

  expect(screen.getByRole('dialog').getAttribute('tabindex')).toBe('-1');
});

test('Escape dismisses the dialog before a control inside the panel hears the key', () => {
  const dismiss = vi.fn<() => void>();
  const insideKeyDown = vi.fn<() => void>();
  render(
    <ModalDialog title="Confirm order" onDismiss={dismiss}>
      <button type="button" onKeyDown={insideKeyDown}>
        Send order
      </button>
    </ModalDialog>,
  );

  fireEvent.keyDown(screen.getByRole('button', { name: 'Send order' }), { key: 'Escape' });

  expect(insideKeyDown).not.toHaveBeenCalled();
  expect(dismiss).toHaveBeenCalledTimes(1);
});

test('closing the dialog hands focus back to its opener and stops listening for keys', () => {
  const dismiss = vi.fn<() => void>();
  const opener = attachedOpener();
  const { unmount } = render(
    <ModalDialog title="Confirm order" onDismiss={dismiss}>
      <button type="button">Send order</button>
    </ModalDialog>,
  );
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Send order' }));

  unmount();

  expect(document.activeElement).toBe(opener);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(dismiss).not.toHaveBeenCalled();
  opener.remove();
});

test('an opener that already left the page is not focused again when the dialog closes', () => {
  const opener = attachedOpener();
  expect(document.activeElement).toBe(opener);
  const openerFocus = vi.spyOn(opener, 'focus');
  const { unmount } = render(
    <ModalDialog title="Confirm order" onDismiss={ignoreDismiss}>
      Confirm the order?
    </ModalDialog>,
  );

  opener.remove();
  unmount();

  expect(openerFocus).not.toHaveBeenCalled();
});

test('a new initialFocusRef takes focus while the dialog stays open', () => {
  const first = createRef<HTMLButtonElement>();
  const second = createRef<HTMLButtonElement>();
  const dialog = (target: RefObject<HTMLElement | null>) => (
    <ModalDialog title="Confirm order" onDismiss={ignoreDismiss} initialFocusRef={target}>
      <button type="button" ref={first}>
        Buy
      </button>
      <button type="button" ref={second}>
        Sell
      </button>
    </ModalDialog>
  );
  const { rerender } = render(dialog(first));

  expect(document.activeElement).toBe(first.current);

  rerender(dialog(second));

  expect(document.activeElement).toBe(second.current);
});
