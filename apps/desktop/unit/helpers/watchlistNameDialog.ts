import { fireEvent, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { InertResizeObserver } from './inertResizeObserver';

/** Stubs the globals a watchlist case runs under: a layout observer that never fires, and reduced motion. */
export function stubDialogEnvironment(): void {
  // The popup hangs by this observer, and a dialog that says reduced motion is on leaves as it opens.
  vi.stubGlobal('ResizeObserver', InertResizeObserver);
  vi.stubGlobal('matchMedia', (): { readonly matches: boolean } => ({ matches: true }));
}

/** The Name field of the open name dialog. */
export function nameField(): HTMLInputElement {
  const field = screen.getByRole('textbox', { name: 'Name' });
  if (!(field instanceof HTMLInputElement)) {
    throw new Error('the name dialog drew no input field');
  }
  return field;
}

/** Types a name into the open dialog's field. */
export function typeName(name: string): void {
  fireEvent.change(nameField(), { target: { value: name } });
}

/** Submits the open name dialog as Enter in its field does, by submitting the form the field sits in. */
export function submitNameDialog(): void {
  const form = nameField().form;
  if (form === null) {
    throw new Error('the name field sits in no form to submit');
  }
  fireEvent.submit(form);
}
