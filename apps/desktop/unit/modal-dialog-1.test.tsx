// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef, type ComponentProps, type ReactNode } from 'react';
import { afterEach, expect, test } from 'vitest';
import { ModalDialog, ModalDialogButton, ModalDialogCloseButton } from '../src/shared/ui/dialog/ModalDialog';

/** The title every dialog in this file shows. */
const TITLE = 'Order ticket';
/** The name the header's × gives itself. */
const DISMISS_LABEL = 'Close the ticket dialog';

type DialogProps = ComponentProps<typeof ModalDialog>;

afterEach(cleanup);

/** The element a selector names, which the case at hand needs to have been rendered. */
function requiredOf<T extends Element>(selector: string, missing: string): T {
  const element = document.querySelector<T>(selector);
  if (element === null) {
    throw new Error(missing);
  }
  return element;
}

/** The panel of the dialog on screen, even while another dialog sits nested in it. */
function panelOf(): HTMLElement {
  return requiredOf<HTMLElement>('[data-modal-dialog]', 'the dialog rendered no panel');
}

/** The backdrop behind the panel: what a press out of the panel lands on. */
function backdropOf(): HTMLElement {
  return requiredOf<HTMLElement>('.modal-dialog-backdrop', 'the dialog rendered no backdrop');
}

/** The fieldset a scrollable dialog wraps its body in. */
function bodyFieldsetOf(): HTMLFieldSetElement {
  return requiredOf<HTMLFieldSetElement>('.modal-dialog-body', 'the dialog rendered no body fieldset');
}

/** What one dialog render recorded, and how to take it down again. */
interface DialogRig {
  /** One entry per `onDismiss` call the dialog made, oldest first. */
  readonly calls: string[];
  unmount(): void;
}

/** Renders the dialog, taking every prop the case does not name from the file's defaults. */
function renderDialog(overrides: Partial<DialogProps> = {}): DialogRig {
  const calls: string[] = [];
  const view = render(
    <ModalDialog
      title={TITLE}
      onDismiss={() => {
        calls.push('dismiss');
      }}
      {...overrides}
    />,
  );
  return { calls, unmount: view.unmount };
}

/** One footer button: the props it varies and the classes and type the DOM must then show. */
interface ButtonCase {
  readonly name: string;
  readonly props: ComponentProps<typeof ModalDialogButton>;
  readonly className: string;
  readonly type: string;
}

/** A button left at its defaults, and one told its variant, its type and a class of its own. */
const BUTTON_CASES: readonly ButtonCase[] = [
  {
    name: 'a footer button left at its defaults',
    props: {},
    className: 'modal-dialog-button primary',
    type: 'button',
  },
  {
    name: 'a secondary submit button with a class of its own',
    props: { variant: 'secondary', type: 'submit', className: 'footer-wide' },
    className: 'modal-dialog-button secondary footer-wide',
    type: 'submit',
  },
];

for (const buttonCase of BUTTON_CASES) {
  test(`${buttonCase.name} carries the classes and the type it was given`, () => {
    render(<ModalDialogButton {...buttonCase.props}>Send</ModalDialogButton>);
    const button = screen.getByRole('button', { name: 'Send' });

    expect(button.className).toBe(buttonCase.className);
    expect(button.getAttribute('type')).toBe(buttonCase.type);
  });
}

test('the header close button shows the × and names itself for assistive technology', () => {
  render(<ModalDialogCloseButton label={DISMISS_LABEL} />);
  const button = screen.getByRole('button', { name: DISMISS_LABEL });

  expect(button.getAttribute('type')).toBe('button');
  expect(button.className).toBe('modal-dialog-close');
  expect(button.textContent).toBe('×');
});

test('a dialog left at its defaults is a compact panel over a plain, still-open backdrop', () => {
  renderDialog({ children: <p>Body</p> });

  expect(panelOf().getAttribute('data-size')).toBe('compact');
  expect(backdropOf().className).toBe('modal-dialog-backdrop');
  expect(panelOf().querySelector('fieldset')).toBeNull();
});

test('a scrollable dialog wraps its body in a fieldset no prop left disabled', () => {
  renderDialog({ layout: 'scrollable', children: <p>Body</p> });

  expect(bodyFieldsetOf().disabled).toBe(false);
});

/** Where focus lands when the dialog opens without an `initialFocusRef`. */
interface FocusCase {
  readonly name: string;
  readonly children: ReactNode;
  /** Which element the case expects to hold focus once the dialog is open. */
  readonly focused: 'first-control' | 'panel';
}

const FOCUS_CASES: readonly FocusCase[] = [
  { name: 'the first control in the body', children: <button>Buy</button>, focused: 'first-control' },
  { name: 'the panel itself when the body holds no control', children: <p>No controls</p>, focused: 'panel' },
];

for (const focusCase of FOCUS_CASES) {
  test(`opening the dialog focuses ${focusCase.name}`, () => {
    renderDialog({ children: focusCase.children });
    const expected = focusCase.focused === 'panel' ? panelOf() : screen.getByRole('button', { name: 'Buy' });

    expect(document.activeElement).toBe(expected);
  });
}

test('opening the dialog focuses the element initialFocusRef names', () => {
  const initialFocus = createRef<HTMLButtonElement>();
  render(
    <>
      <button ref={initialFocus}>Opener</button>
      <ModalDialog title={TITLE} onDismiss={() => undefined} initialFocusRef={initialFocus}>
        <button>Buy</button>
      </ModalDialog>
    </>,
  );

  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Opener' }));
});

/** One keystroke aimed at a control inside the panel. */
interface KeyCase {
  readonly label: string;
  readonly key: string;
  /** Whether the control inside the panel still receives the keystroke. */
  readonly reachesControl: boolean;
  /** How many times the keystroke dismisses the dialog. */
  readonly dismissals: number;
}

const KEY_CASES: readonly KeyCase[] = [
  { label: 'a typed character', key: 'a', reachesControl: true, dismissals: 0 },
  { label: 'Escape', key: 'Escape', reachesControl: false, dismissals: 1 },
  { label: 'Tab', key: 'Tab', reachesControl: false, dismissals: 0 },
];

/** The body a keystroke case aims at: one control that records the keys which still reach it. */
function keyReceivingBody(reached: string[]): ReactNode {
  return (
    <button
      onKeyDown={(event) => {
        reached.push(event.key);
      }}
    >
      Buy
    </button>
  );
}

for (const keyCase of KEY_CASES) {
  test(`${keyCase.label} aimed at a control inside the panel`, () => {
    const reached: string[] = [];
    const rig = renderDialog({ children: keyReceivingBody(reached) });

    fireEvent.keyDown(screen.getByRole('button', { name: 'Buy' }), { key: keyCase.key });

    expect(reached).toStrictEqual(keyCase.reachesControl ? [keyCase.key] : []);
    expect(rig.calls).toHaveLength(keyCase.dismissals);
  });
}

/** Something over the panel that owns the keyboard, so the dialog under it keeps out of the way. */
interface OwnedCase {
  readonly name: string;
  readonly overlay: ReactNode;
}

const OWNED_CASES: readonly OwnedCase[] = [
  { name: 'a dialog nested over the panel', overlay: <div role="dialog" aria-label="Guide" /> },
  {
    name: 'an open popup of a control in the panel',
    overlay: (
      <button aria-haspopup="listbox" aria-expanded="true">
        Open
      </button>
    ),
  },
];

for (const ownedCase of OWNED_CASES) {
  test(`Escape and a backdrop press leave the dialog open with ${ownedCase.name} present`, () => {
    const reached: string[] = [];
    const rig = renderDialog({ children: keyReceivingBody(reached), overlay: ownedCase.overlay });

    fireEvent.keyDown(screen.getByRole('button', { name: 'Buy' }), { key: 'Escape' });
    fireEvent.pointerDown(backdropOf());
    fireEvent.click(backdropOf());

    expect(reached).toStrictEqual(['Escape']);
    expect(rig.calls).toStrictEqual([]);
  });
}

test('unmounting hands focus back to the element that held it and stops listening for Escape', () => {
  const opener = render(<button>Opener</button>);
  opener.getByRole('button').focus();
  const rig = renderDialog({ children: <button>Buy</button> });

  rig.unmount();

  expect(document.activeElement).toBe(opener.getByRole('button'));
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(rig.calls).toStrictEqual([]);
});
