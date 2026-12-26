// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { OpacityControl } from '../src/shared/ui/colorPicker/OpacityControl';

/** The colour the control is mounted on: `#aa33cc` at alpha 0x33, which reads as exactly 20%. */
const BASE_COLOR = '#aa33cc33';

/** Text that is no colour at all: it has no alpha to read, yet the control leaves it as it is. */
const UNREADABLE_COLOR = 'teal-ish';

/** One text typed into the percent field, and the colour the control makes of it. */
interface AppliedPercent {
  readonly name: string;
  readonly text: string;
  /** The colour handed to onChange, exactly as the source computes it for that text. */
  readonly handedOver: string;
}

/**
 * Every text the field turns into an opacity: both ends of the range, one whole percent beyond each end,
 * and fractions the field rounds to a whole percent before it asks for that opacity.
 */
const APPLIED_PERCENTS: readonly AppliedPercent[] = [
  { name: 'the bottom of the range', text: '0', handedOver: '#aa33cc00' },
  { name: 'a whole percent below the bottom', text: '-1', handedOver: '#aa33cc00' },
  { name: 'the top of the range', text: '100', handedOver: '#aa33cc' },
  { name: 'a whole percent above the top', text: '101', handedOver: '#aa33cc' },
  { name: 'a fraction under one step up', text: '33.4', handedOver: '#aa33cc54' },
  { name: 'a fraction over one step up', text: '33.6', handedOver: '#aa33cc57' },
  { name: 'half of one percent', text: '0.5', handedOver: '#aa33cc03' },
  { name: 'half of one percent below zero', text: '-0.5', handedOver: '#aa33cc00' },
];

/** Texts a number field may hold that name no finite percent: the control hands nothing over for them. */
const OVERFLOW_TEXTS: readonly string[] = ['1e999', '-1e999'];

/** Colours the control reads as fully opaque, with the solid colour its slider track is painted in. */
const OPAQUE_COLOURS: readonly { name: string; color: string; track: string }[] = [
  { name: 'a six-digit colour', color: '#aa33cc', track: '#aa33cc' },
  { name: 'text that is no colour', color: UNREADABLE_COLOR, track: UNREADABLE_COLOR },
];

afterEach(cleanup);

/** Mounts the control on one colour and keeps the spy that records every colour it hands over. */
function mountControl(color: string = BASE_COLOR) {
  const onChange = vi.fn<(color: string) => void>();
  const { container } = render(<OpacityControl color={color} onChange={onChange} />);
  return {
    container,
    slider: screen.getByRole('slider') as HTMLInputElement,
    field: screen.getByLabelText('Opacity percent') as HTMLInputElement,
    onChange,
  };
}

test('both inputs span whole percents from none to all, each under its own class', () => {
  const { slider, field } = mountControl();

  expect([slider.type, slider.min, slider.max, slider.step]).toEqual(['range', '0', '100', '1']);
  expect([field.type, field.min, field.max, field.step]).toEqual(['number', '0', '100', '1']);
  expect(slider.className).toBe('color-opacity-slider');
  expect(field.className).toBe('color-opacity-percent');
});

test('the slider is painted on the solid colour of its colour and named by the section title', () => {
  const { container, slider } = mountControl();
  const title = screen.getByText('Opacity');

  expect(container.firstElementChild?.className).toBe('color-opacity');
  expect(title.className).toBe('color-section-title');
  expect(slider.getAttribute('aria-labelledby')).toBe(title.id);
  expect(slider.style.getPropertyValue('--opacity-color')).toBe('#aa33cc');
});

for (const applied of APPLIED_PERCENTS) {
  test(`typing ${applied.name} hands over ${applied.handedOver} and stays in the field`, () => {
    const { field, onChange } = mountControl();

    fireEvent.change(field, { target: { value: applied.text } });

    expect(onChange.mock.calls).toEqual([[applied.handedOver]]);
    expect(field.value).toBe(applied.text);
  });
}

for (const text of OVERFLOW_TEXTS) {
  test(`typing ${text}, which names no finite percent, hands nothing over`, () => {
    const { slider, field, onChange } = mountControl();

    fireEvent.change(field, { target: { value: text } });

    expect(onChange.mock.calls).toEqual([]);
    expect(slider.value).toBe('20');
  });
}

test('an emptied field hands over nothing and shows the colour opacity again once left', () => {
  const { field, onChange } = mountControl();

  fireEvent.change(field, { target: { value: '' } });

  expect(onChange.mock.calls).toEqual([]);
  expect(field.value).toBe('');

  fireEvent.blur(field);

  expect(onChange.mock.calls).toEqual([]);
  expect(field.value).toBe('20');
});

test('a slider move after the field was emptied hands over the slider percent and drops the emptiness', () => {
  const { slider, field, onChange } = mountControl();
  fireEvent.change(field, { target: { value: '' } });

  fireEvent.change(slider, { target: { value: '60' } });

  expect(onChange.mock.calls).toEqual([['#aa33cc99']]);
  expect(field.value).toBe('20');
});

for (const opaque of OPAQUE_COLOURS) {
  test(`${opaque.name} reads as fully opaque and paints the track ${opaque.track}`, () => {
    const { slider, field } = mountControl(opaque.color);

    expect(slider.value).toBe('100');
    expect(field.value).toBe('100');
    expect(slider.style.getPropertyValue('--opacity-color')).toBe(opaque.track);
  });
}

test('a percent typed over a colour that is no colour hands the text back unchanged', () => {
  const { field, onChange } = mountControl(UNREADABLE_COLOR);

  fireEvent.change(field, { target: { value: '40' } });

  expect(onChange.mock.calls).toEqual([[UNREADABLE_COLOR]]);
});
