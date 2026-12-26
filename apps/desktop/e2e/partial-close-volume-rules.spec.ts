import { expect, test } from '@playwright/test';
import {
  fullVolume,
  partialCloseTitle,
  partialVolumeMessage,
  snapSliderMove,
  snapSliderPosition,
  stepVolumeText,
  volumeSliderPosition,
  volumeSliderScale,
  type PartialCloseLimits,
  type PartialVolumeIssue,
} from '../src/shared/trading/partialCloseVolume';

// Pure coverage: every exported rule is called directly, without a browser.
const lotLimits = (volume: string, min = '0.01', step = '0.01'): PartialCloseLimits => ({ volume, min, step });

test('the popover title names the symbol and the side in upper case', () => {
  expect(partialCloseTitle({ symbol: 'EURUSD', side: 'buy' })).toBe('Close part of EURUSD BUY');
  expect(partialCloseTitle({ symbol: 'XAUUSD', side: 'Sell' })).toBe('Close part of XAUUSD SELL');
});

test('fullVolume renders the whole position volume through the display rule', () => {
  expect(fullVolume(lotLimits('1.00'))).toBe('1');
  expect(fullVolume(lotLimits('0.10', '0.04'))).toBe('0.1');
  expect(fullVolume(lotLimits('0.10000000', '0.01000000', '0.01000000'))).toBe('0.1');
});

test('fullVolume keeps the raw volume when the limits cannot be read', () => {
  expect(fullVolume(lotLimits('1x'))).toBe('1x');
  expect(fullVolume(lotLimits('1', '0', '0.01'))).toBe('1');
  expect(fullVolume(lotLimits('1', '0.01', '0'))).toBe('1');
});

const copyLimits = lotLimits('0.50', '0.01', '0.01');
const belowMinimumCopy = 'Enter at least 0.01 units.';
const remainderCopy = 'The amount left would be below the 0.01 units minimum. Close all instead.';

const inlineMessages: { issue: PartialVolumeIssue; message: string | undefined }[] = [
  { issue: 'unreadable', message: belowMinimumCopy },
  { issue: 'below-min', message: belowMinimumCopy },
  { issue: 'above-position', message: 'The position is only 0.5 units.' },
  { issue: 'remainder-below-min', message: remainderCopy },
  { issue: 'off-step', message: undefined },
];

for (const { issue, message } of inlineMessages) {
  test(`the inline message for ${issue} quotes the limits`, () => {
    expect(partialVolumeMessage(issue, copyLimits)).toBe(message);
  });
}

test('the inline messages follow the limits they are given', () => {
  const wide = lotLimits('1.25', '0.05', '0.05');
  expect(partialVolumeMessage('below-min', wide)).toBe('Enter at least 0.05 units.');
  expect(partialVolumeMessage('above-position', wide)).toBe('The position is only 1.25 units.');
  expect(partialVolumeMessage('remainder-below-min', wide)).toBe(
    'The amount left would be below the 0.05 units minimum. Close all instead.',
  );
});

test('stepping stops on the minimum and on the position volume', () => {
  const twoMinLots = lotLimits('1.00', '0.02', '0.01');
  // The step up from one lot lands exactly on the two-lot minimum.
  expect(stepVolumeText(twoMinLots, '0.01', 1)).toBe('0.02');
  expect(stepVolumeText(twoMinLots, '0.02', -1)).toBe('0.02');
  expect(stepVolumeText(twoMinLots, '0.03', -1)).toBe('0.02');
  // The step up lands exactly on the position volume, and one past it clamps back.
  expect(stepVolumeText(lotLimits('0.30'), '0.29', 1)).toBe('0.3');
  expect(stepVolumeText(lotLimits('0.30'), '0.30', 1)).toBe('0.3');
});

test('slider snapping pins the minimum, the gap edges and the full position', () => {
  const gap = lotLimits('0.10', '0.04');
  expect(snapSliderPosition(gap, 3)).toBe(4);
  expect(snapSliderPosition(gap, 4)).toBe(4);
  expect(snapSliderPosition(gap, 5)).toBe(5);
  expect(snapSliderPosition(gap, 6)).toBe(6);
  expect(snapSliderPosition(gap, 7)).toBe(6);
  expect(snapSliderPosition(gap, 8)).toBe(6);
  expect(snapSliderPosition(gap, 9)).toBe(10);
  expect(snapSliderPosition(gap, 10)).toBe(10);
  expect(snapSliderPosition(gap, 11)).toBe(10);
});

test('a gap as wide as the minimum still snaps to the nearer edge', () => {
  const even = lotLimits('0.08', '0.04');
  expect(volumeSliderScale(even)).toEqual({ min: 4, max: 8 });
  expect(snapSliderPosition(even, 5)).toBe(4);
  expect(snapSliderPosition(even, 6)).toBe(4);
  expect(snapSliderPosition(even, 7)).toBe(8);
});

const snapEdgeCases: { name: string; limits: PartialCloseLimits; position: number; snapped: number }[] = [
  { name: 'a volume below the minimum', limits: lotLimits('0.05', '0.1', '0.01'), position: 3, snapped: 10 },
  { name: 'a position at the last partial', limits: lotLimits('0.20', '0.06', '0.01'), position: 14, snapped: 14 },
];

for (const { name, limits, position, snapped } of snapEdgeCases) {
  test(`slider snapping handles ${name}`, () => {
    expect(snapSliderPosition(limits, position)).toBe(snapped);
  });
}

test('a single keyboard step onto the full position stays on it', () => {
  const gap = lotLimits('0.10', '0.04');
  expect(snapSliderMove(gap, 11, 10)).toBe(10);
  expect(snapSliderMove(gap, 9, 10)).toBe(10);
  expect(snapSliderMove(gap, 6, 5)).toBe(5);
  expect(snapSliderMove(gap, 4, 3)).toBe(4);
  expect(snapSliderMove(gap, 7, 7)).toBe(6);
});

test('a slider position exists only for a volume the check accepts', () => {
  const l = lotLimits('0.10');
  expect(volumeSliderPosition(l, '0.05')).toBe(5);
  expect(volumeSliderPosition(l, '0.10')).toBe(10);
  expect(volumeSliderPosition(l, '0.005')).toBeUndefined();
  expect(volumeSliderPosition(l, '0.015')).toBeUndefined();
  expect(volumeSliderPosition(l, '0.11')).toBeUndefined();
  expect(volumeSliderPosition(l, '')).toBeUndefined();
});
