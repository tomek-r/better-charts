// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { OpacityControl } from '../src/shared/ui/colorPicker/OpacityControl';

/** The colour the control is mounted on: `#336699` at alpha 0x80, which reads as 50%. */
const BASE_COLOR = '#33669980';

/** One text typed into the percent field, and what the control makes of it. */
interface TypedCase {
  readonly name: string;
  readonly text: string;
  /** The colour the change hands over, or undefined when the text applies no opacity. */
  readonly applied: string | undefined;
  /** What the percent field shows once the change is done. */
  readonly shown: string;
}

/**
 * The percent field is a number field, so text that is no number never reaches the control: the field
 * keeps nothing of it, the change carries an empty text and the colour stays as it was.
 */
const TYPED_CASES: readonly TypedCase[] = [
  { name: 'a percent under the colour opacity', text: '40', applied: '#33669966', shown: '40' },
  { name: 'zero', text: '0', applied: '#33669900', shown: '0' },
  { name: 'the whole', text: '100', applied: '#336699', shown: '100' },
  { name: 'a percent over the whole', text: '150', applied: '#336699', shown: '150' },
  { name: 'a negative percent', text: '-50', applied: '#33669900', shown: '-50' },
  { name: 'no text at all', text: '', applied: undefined, shown: '' },
  { name: 'blank space only', text: '   ', applied: undefined, shown: '' },
  { name: 'letters', text: 'abc', applied: undefined, shown: '' },
];

afterEach(cleanup);

/** Mounts the control on one colour at 50%, with a spy for every colour the control hands over. */
function renderControl() {
  const onChange = vi.fn<(color: string) => void>();
  render(<OpacityControl color={BASE_COLOR} onChange={onChange} />);
  return {
    slider: screen.getByRole('slider') as HTMLInputElement,
    percentField: screen.getByLabelText('Opacity percent') as HTMLInputElement,
    onChange,
  };
}

test('the control shows the slider and the percent field at the opacity of its colour', () => {
  const { slider, percentField } = renderControl();

  expect(slider.value).toBe('50');
  expect(percentField.value).toBe('50');
});

for (const typedCase of TYPED_CASES) {
  test(`the percent field takes ${typedCase.name} and hands over ${typedCase.applied ?? 'nothing'}`, () => {
    const { percentField, onChange } = renderControl();

    fireEvent.change(percentField, { target: { value: typedCase.text } });

    expect(onChange.mock.calls).toEqual(typedCase.applied === undefined ? [] : [[typedCase.applied]]);
    expect(percentField.value).toBe(typedCase.shown);
  });
}

test('a slider change hands over the colour at the slider opacity and drops the text typed before', () => {
  const { slider, percentField, onChange } = renderControl();
  fireEvent.change(percentField, { target: { value: '40' } });

  fireEvent.change(slider, { target: { value: '60' } });

  expect(onChange.mock.calls).toEqual([['#33669966'], ['#33669999']]);
  expect(percentField.value).toBe('50');
});

test('leaving the percent field drops the typed text for the opacity of the colour, applying nothing', () => {
  const { percentField, onChange } = renderControl();
  fireEvent.change(percentField, { target: { value: '40' } });

  fireEvent.blur(percentField);

  expect(onChange.mock.calls).toEqual([['#33669966']]);
  expect(percentField.value).toBe('50');
});
