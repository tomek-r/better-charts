import { expect, test } from '@playwright/test';
import {
  checkPartialVolume,
  partialCloseLimits,
  presetVolume,
  remainingVolume,
  sliderPositionVolume,
  snapSliderMove,
  snapSliderPosition,
  snapVolumeText,
  stepVolumeText,
  volumeSliderPosition,
  volumeSliderScale,
  type PartialCloseLimits,
} from '../src/shared/trading/partialCloseVolume';

// Pure-module coverage (no browser): the rules mirror the Rust domain module.
const limits = (volume: string, min = '0.01', step = '0.01'): PartialCloseLimits => ({ volume, min, step });

test('partial close is only offered for a splittable position with a capability and broker limits', () => {
  const position = { volume: '0.10', volumeMin: '0.01', volumeStep: '0.01' };
  expect(partialCloseLimits(position, true)).toEqual(limits('0.10'));
  expect(partialCloseLimits(position, false)).toBeUndefined();
  expect(partialCloseLimits({ ...position, volumeMin: null }, true)).toBeUndefined();
  expect(partialCloseLimits({ ...position, volumeStep: undefined }, true)).toBeUndefined();
  expect(partialCloseLimits({ ...position, volume: '0.01' }, true)).toBeUndefined();
  expect(partialCloseLimits({ ...position, volume: '0.02' }, true)).toBeDefined();
  expect(partialCloseLimits({ ...position, volumeStep: '0' }, true)).toBeUndefined();
});

test('checkPartialVolume validates min, position, step and remainder exactly', () => {
  const l = limits('1.00');
  expect(checkPartialVolume(l, '0.30')).toEqual({ ok: true, volume: '0.3', closesAll: false });
  expect(checkPartialVolume(l, '0,3')).toEqual({ ok: true, volume: '0.3', closesAll: false });
  expect(checkPartialVolume(l, '1')).toEqual({ ok: true, volume: '1', closesAll: true });
  expect(checkPartialVolume(l, '0.005')).toEqual({ ok: false, issue: 'below-min' });
  expect(checkPartialVolume(l, '1.01')).toEqual({ ok: false, issue: 'above-position' });
  expect(checkPartialVolume(l, '0.305')).toEqual({ ok: false, issue: 'off-step' });
  expect(checkPartialVolume(l, '')).toEqual({ ok: false, issue: 'unreadable' });
  expect(checkPartialVolume(l, 'abc')).toEqual({ ok: false, issue: 'unreadable' });
  expect(checkPartialVolume(l, '-1')).toEqual({ ok: false, issue: 'unreadable' });
  expect(checkPartialVolume(limits('0.10'), '0.10')).toMatchObject({ ok: true, closesAll: true });
  expect(checkPartialVolume(limits('0.10', '0.04', '0.01'), '0.07')).toEqual({
    ok: false,
    issue: 'remainder-below-min',
  });
  // 0.1 + 0.2 style float traps must not matter.
  expect(checkPartialVolume(limits('0.3', '0.1', '0.1'), '0.1')).toMatchObject({ ok: true });
  expect(checkPartialVolume(limits('0.3', '0.1', '0.1'), '0.2')).toMatchObject({ ok: true });
  expect(checkPartialVolume(limits('0.3', '0.1', '0.1'), '0.15')).toEqual({ ok: false, issue: 'off-step' });
});

test('presets round down to the step and are hidden when not a valid partial volume', () => {
  expect(presetVolume(limits('1.00'), 25)).toBe('0.25');
  expect(presetVolume(limits('0.10'), 25)).toBe('0.02');
  expect(presetVolume(limits('0.10'), 75)).toBe('0.07');
  expect(presetVolume(limits('0.02'), 25)).toBeUndefined();
  expect(presetVolume(limits('0.02'), 50)).toBe('0.01');
  expect(presetVolume(limits('0.05'), 75)).toBe('0.03');
  expect(presetVolume(limits('1.00', '0.10', '0.10'), 25)).toBe('0.2');
  expect(presetVolume(limits('1', '1', '1'), 50)).toBeUndefined();
  expect(presetVolume(limits('10', '1', '1'), 25)).toBe('2');
  // Rounded volume leaves a remainder below min: hidden.
  expect(presetVolume(limits('0.05', '0.03', '0.01'), 50)).toBeUndefined();
});

test('snap, step and remaining volume stay on the lot grid', () => {
  const l = limits('1.00');
  expect(snapVolumeText(l, '0,337')).toBe('0.33');
  expect(snapVolumeText(l, 'x')).toBe('x');
  expect(stepVolumeText(l, '0.30', 1)).toBe('0.31');
  expect(stepVolumeText(l, '0.30', -1)).toBe('0.29');
  expect(stepVolumeText(l, '0.01', -1)).toBe('0.01');
  expect(stepVolumeText(l, '1.00', 1)).toBe('1');
  expect(stepVolumeText(l, '', 1)).toBe('0.02');
  expect(remainingVolume(l, '0.30')).toBe('0.7');
});

test('results derived from 8-decimal limits carry no trailing zeros', () => {
  const l = limits('0.10000000', '0.01000000', '0.01000000');
  expect(presetVolume(l, 50)).toBe('0.05');
  expect(remainingVolume(l, '0.05')).toBe('0.05');
  expect(stepVolumeText(l, '0.05', 1)).toBe('0.06');
  expect(snapVolumeText(l, '0.057')).toBe('0.05');
  expect(checkPartialVolume(l, '0.05')).toEqual({ ok: true, volume: '0.05', closesAll: false });
});

test('slider positions are whole lot steps mapped to exact decimals', () => {
  const l = limits('0.10');
  expect(volumeSliderScale(l)).toEqual({ min: 1, max: 10 });
  expect(volumeSliderPosition(l, '0.05')).toBe(5);
  expect(volumeSliderPosition(l, '0.1')).toBe(10);
  expect(volumeSliderPosition(l, 'abc')).toBeUndefined();
  expect(sliderPositionVolume(l, 7)).toBe('0.07');
  expect(sliderPositionVolume(l, 10)).toBe('0.1');
  expect(snapSliderPosition(l, 0)).toBe(1);
  expect(snapSliderPosition(l, 99)).toBe(10);
  const coarse = limits('1', '0.1', '0.1');
  expect(volumeSliderScale(coarse)).toEqual({ min: 1, max: 10 });
  expect(sliderPositionVolume(coarse, 3)).toBe('0.3');
  expect(sliderPositionVolume(coarse, 10)).toBe('1');
});

test('slider snaps the invalid remainder gap to V - m or V', () => {
  // V 0.10, m 0.04: positions 7, 8, 9 would leave less than 0.04.
  const l = limits('0.10', '0.04', '0.01');
  expect(volumeSliderScale(l)).toEqual({ min: 4, max: 10 });
  expect(snapSliderPosition(l, 6)).toBe(6);
  expect(snapSliderPosition(l, 7)).toBe(6);
  expect(snapSliderPosition(l, 8)).toBe(6);
  expect(snapSliderPosition(l, 9)).toBe(10);
  expect(sliderPositionVolume(l, 9)).toBe('0.1');
  expect(sliderPositionVolume(l, 7)).toBe('0.06');
  // A single step crosses the gap in its own direction instead of snapping back.
  expect(snapSliderMove(l, 6, 7)).toBe(10);
  expect(snapSliderMove(l, 10, 9)).toBe(6);
  expect(snapSliderMove(l, 3, 9)).toBe(10);
  for (let position = 1; position <= 12; position += 1) {
    const volume = sliderPositionVolume(l, position);
    expect(checkPartialVolume(l, volume).ok).toBe(true);
  }
});

const unreadableLimitCases: { label: string; limits: PartialCloseLimits }[] = [
  { label: 'an unreadable position volume', limits: limits('x') },
  { label: 'an unreadable minimum', limits: limits('1', 'x') },
  { label: 'an unreadable step', limits: limits('1', '0.01', 'x') },
  { label: 'a zero minimum', limits: limits('1', '0') },
  { label: 'a zero step', limits: limits('1', '0.01', '0') },
];

for (const unreadable of unreadableLimitCases) {
  test(`unreadable broker limits (${unreadable.label}) disable every volume rule`, () => {
    const l = unreadable.limits;
    expect(checkPartialVolume(l, '0.5')).toEqual({ ok: false, issue: 'unreadable' });
    expect(presetVolume(l, 50)).toBeUndefined();
    expect(volumeSliderScale(l)).toBeUndefined();
    expect(volumeSliderPosition(l, '0.5')).toBeUndefined();
    expect(snapVolumeText(l, '0.555')).toBe('0.555');
    expect(stepVolumeText(l, '0.5', 1)).toBe('0.5');
    expect(remainingVolume(l, '0.5')).toBe(l.volume);
    expect(sliderPositionVolume(l, 5)).toBe(l.volume);
    expect(snapSliderPosition(l, 5)).toBe(5);
    expect(snapSliderMove(l, 5, 6)).toBe(6);
  });
}

test('partial close is not offered when the position volume is off the lot step', () => {
  const position = { volume: '0.105', volumeMin: '0.01', volumeStep: '0.01' };
  expect(partialCloseLimits(position, true)).toBeUndefined();
});

test('padded input and non-numeric text keep the default single-lot rules', () => {
  const l = limits('1.00');
  expect(checkPartialVolume(l, ' 0.3 ')).toEqual({ ok: true, volume: '0.3', closesAll: false });
  expect(remainingVolume(l, 'abc')).toBe('1.00');
  expect(presetVolume(l, 100)).toBeUndefined();
  expect(snapSliderPosition(l, Number.NaN)).toBeNaN();
  expect(stepVolumeText(l, '0.3000', 1)).toBe('0.31');
  // Finer-than-grid text steps up from the minimum instead of from a partial value.
  expect(stepVolumeText(l, '0.305', 1)).toBe('0.02');
});

test('a two-tenth lot steps, presets and maps the slider on its own grid', () => {
  const l = limits('1', '0.2', '0.2');
  expect(presetVolume(l, 50)).toBe('0.4');
  expect(stepVolumeText(l, '0.5', 1)).toBe('0.6');
  expect(stepVolumeText(l, '0.5', -1)).toBe('0.4');
  expect(stepVolumeText(l, '0.2', -1)).toBe('0.2');
  expect(volumeSliderPosition(l, '0.4')).toBe(2);
});

test('slider movement across the invalid remainder gap continues in the arrow direction', () => {
  const l = limits('1', '0.3', '0.2');
  expect(volumeSliderScale(l)).toEqual({ min: 2, max: 5 });
  expect(sliderPositionVolume(l, 3)).toBe('0.6');
  expect(sliderPositionVolume(l, 4)).toBe('0.6');
  expect(snapSliderMove(l, 3, 4)).toBe(5);
  expect(snapSliderMove(l, 5, 4)).toBe(3);
  expect(snapSliderMove(l, 2, 3)).toBe(3);
  expect(snapSliderMove(l, 5, 6)).toBe(5);
});

test('slider gap positions snap to the nearer valid edge', () => {
  const coarse = limits('0.5', '0.3', '0.1');
  expect(snapSliderPosition(coarse, 4)).toBe(3);
  const fine = limits('0.10', '0.04', '0.01');
  expect(snapSliderMove(fine, 5, 7)).toBe(6);
});
