// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { CloseKeepSlider } from '../src/features/partial-close/CloseKeepSlider';
import type { PartialCloseLimits } from '../src/shared/trading/partialCloseVolume';

afterEach(cleanup);

/** A splittable 1.00-lot position: 0.10 minimum and 0.10 step, so the slider spans positions 1 to 10. */
const LOTS: PartialCloseLimits = { volume: '1.00', min: '0.10', step: '0.10' };

/** What every case carries: a name, the position limits and the volume already closed. */
interface BarInput {
  readonly name: string;
  readonly limits: PartialCloseLimits;
  readonly closed: string;
}

/** A scale, the thumb's position on it and the fill ratio the bar paints for that position. */
interface FillCase extends BarInput {
  readonly min: string;
  readonly max: string;
  readonly position: string;
  readonly fillRatio: string;
}

/** A volume whose accessible value text the bar must announce. */
interface ValueTextCase extends BarInput {
  readonly valueText: string;
}

/** A slider move as the browser reports it, and the volume the bar must hand back. */
interface MoveCase extends BarInput {
  readonly movedTo: string;
  readonly reported: string;
}

/** Renders the bar over a fresh volume callback; returns the container the hidden cases assert on. */
function renderBar(limits: PartialCloseLimits, closed: string) {
  const onChange = vi.fn<(volume: string) => void>();
  const view = render(<CloseKeepSlider limits={limits} closed={closed} onChange={onChange} />);
  return { container: view.container, onChange };
}

/** The bar's one range input, found the way the accessibility tree names it. */
function shownSlider(): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>('Close volume');
}

test('a valid partial volume renders the bar at its lot step, labelled with the close and the keep', () => {
  const { container } = renderBar(LOTS, '0.50');
  const slider = shownSlider();
  const labels = container.querySelectorAll('.partial-bar-labels span');

  expect(slider.type).toBe('range');
  expect(slider.className).toBe('partial-slider');
  expect(slider.min).toBe('1');
  expect(slider.max).toBe('10');
  expect(slider.step).toBe('1');
  expect(slider.value).toBe('5');
  expect(slider.parentElement?.className).toBe('partial-bar-group');
  expect([...labels].map((label) => label.textContent)).toEqual(['Close 0.5', 'Keep 0.5']);
});

/** Fill along the thumb's travel: (position - min) / (max - min); 0 when the scale cannot move. */
const FILL_CASES: readonly FillCase[] = [
  {
    name: 'a position in the middle of the travel',
    limits: LOTS,
    closed: '0.50',
    min: '1',
    max: '10',
    position: '5',
    fillRatio: String(4 / 9),
  },
  {
    name: 'the minimum volume at the left end of the travel',
    limits: LOTS,
    closed: '0.10',
    min: '1',
    max: '10',
    position: '1',
    fillRatio: '0',
  },
  {
    name: 'the whole volume at the right end of the travel',
    limits: LOTS,
    closed: '1.00',
    min: '1',
    max: '10',
    position: '10',
    fillRatio: '1',
  },
  {
    name: 'a scale with no travel, where min and max are the same step',
    limits: { volume: '0.01', min: '0.01', step: '0.01' },
    closed: '0.01',
    min: '1',
    max: '1',
    position: '1',
    fillRatio: '0',
  },
];

for (const fill of FILL_CASES) {
  test(`the bar fills ${fill.fillRatio} for ${fill.name}`, () => {
    renderBar(fill.limits, fill.closed);
    const slider = shownSlider();

    expect(slider.min).toBe(fill.min);
    expect(slider.max).toBe(fill.max);
    expect(slider.value).toBe(fill.position);
    expect(slider.style.getPropertyValue('--partial-fill-ratio')).toBe(fill.fillRatio);
  });
}

/** The accessible value text names the closed share and the whole position, both stripped of padded zeros. */
const VALUE_TEXT_CASES: readonly ValueTextCase[] = [
  { name: 'a half-closed 1.00-lot position', limits: LOTS, closed: '0.50', valueText: 'Close 0.5 of 1 units' },
  {
    name: 'a tenth of a 0.30-lot position',
    limits: { volume: '0.30', min: '0.10', step: '0.10' },
    closed: '0.10',
    valueText: 'Close 0.1 of 0.3 units',
  },
];

for (const valueTextCase of VALUE_TEXT_CASES) {
  test(`the slider announces ${valueTextCase.valueText} for ${valueTextCase.name}`, () => {
    renderBar(valueTextCase.limits, valueTextCase.closed);

    expect(shownSlider().getAttribute('aria-valuetext')).toBe(valueTextCase.valueText);
  });
}

/** Inputs without a scale or without a valid slider position: the bar must render nothing at all. */
const HIDDEN_CASES: readonly BarInput[] = [
  { name: 'a zero minimum lot', limits: { volume: '1.00', min: '0', step: '0.10' }, closed: '0.50' },
  { name: 'an unreadable lot step', limits: { volume: '1.00', min: '0.10', step: '' }, closed: '0.50' },
  { name: 'a closed volume off the lot step', limits: LOTS, closed: '0.15' },
  { name: 'a closed volume below the minimum', limits: LOTS, closed: '0.05' },
  { name: 'a closed volume above the whole position', limits: LOTS, closed: '2.00' },
  { name: 'a closed volume that is not a number', limits: LOTS, closed: '0.5 lots' },
  { name: 'an empty closed volume', limits: LOTS, closed: '' },
];

for (const hidden of HIDDEN_CASES) {
  test(`the bar renders nothing for ${hidden.name}`, () => {
    const { container } = renderBar(hidden.limits, hidden.closed);

    expect(container.firstChild).toBeNull();
  });
}

/** A slider move as the browser reports it: the raw position, and the volume the bar must report back. */
const MOVE_CASES: readonly MoveCase[] = [
  {
    name: 'a one-step arrow key into the remainder gap',
    limits: { volume: '0.50', min: '0.20', step: '0.10' },
    closed: '0.30',
    movedTo: '4',
    reported: '0.5',
  },
  {
    name: 'a two-step drag down from the middle of the travel',
    limits: LOTS,
    closed: '0.50',
    movedTo: '3',
    reported: '0.3',
  },
  {
    name: 'a drag to the end of the range',
    limits: LOTS,
    closed: '0.50',
    movedTo: '10',
    reported: '1',
  },
];

for (const move of MOVE_CASES) {
  test(`moving the slider reports ${move.reported} for ${move.name}`, () => {
    const { onChange } = renderBar(move.limits, move.closed);
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(shownSlider(), { target: { value: move.movedTo } });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(move.reported);
  });
}
