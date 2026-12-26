// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { focusElement } from '../src/shared/ui/focus/focusElement';

/** A field of the simulated page; jsdom only moves focus onto an element the document holds. */
function mountedField(): HTMLInputElement {
  const field = document.createElement('input');
  document.body.append(field);
  return field;
}

test('the element the ref holds takes the focus', () => {
  const field = mountedField();

  focusElement({ current: field });

  expect(document.activeElement).toBe(field);
});

test('an empty ref leaves the focus where it was and does not throw', () => {
  const field = mountedField();
  field.focus();

  expect(() => focusElement({ current: null })).not.toThrow();

  expect(document.activeElement).toBe(field);
});
