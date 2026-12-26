// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { SegmentedChoice, type SegmentedOption } from '../src/shared/ui/colorPicker/SegmentedChoice';

/** The thickness choice under test: each option previews its own line, named by its label. */
const THICKNESS_OPTIONS: readonly SegmentedOption<string>[] = [
  { value: 'thin', label: 'Thin', preview: <span className="preview-thin" /> },
  { value: 'medium', label: 'Medium', preview: <span className="preview-medium" /> },
  { value: 'thick', label: 'Thick', preview: <span className="preview-thick" /> },
];

/** The pressed attribute every thickness button carries while `medium` is the current value. */
const PRESSED_FOR_MEDIUM: readonly (readonly [label: string, pressed: string])[] = [
  ['Thin', 'false'],
  ['Medium', 'true'],
  ['Thick', 'false'],
];

afterEach(cleanup);

/** Renders the thickness choice on one current value, handing every change to `onChange`. */
function renderChoice(value: string, onChange: (value: string) => void): void {
  render(<SegmentedChoice label="Thickness" options={THICKNESS_OPTIONS} value={value} onChange={onChange} />);
}

test('the choice draws a button named by each option label, pressing only the current value', () => {
  renderChoice('medium', vi.fn<(value: string) => void>());

  expect(screen.getByText('Thickness').textContent).toBe('Thickness');
  expect(screen.getByRole('group', { name: 'Thickness' })).toBeTruthy();
  expect(screen.getAllByRole('button')).toHaveLength(THICKNESS_OPTIONS.length);
  for (const [label, pressed] of PRESSED_FOR_MEDIUM) {
    expect(screen.getByRole('button', { name: label }).getAttribute('aria-pressed'), label).toBe(pressed);
  }
});

test('each button reports its own option value on click, the current option included', () => {
  const onChange = vi.fn<(value: string) => void>();
  renderChoice('thin', onChange);

  for (const option of THICKNESS_OPTIONS) {
    fireEvent.click(screen.getByRole('button', { name: option.label }));
  }

  expect(onChange.mock.calls).toEqual(THICKNESS_OPTIONS.map((option) => [option.value]));
});
