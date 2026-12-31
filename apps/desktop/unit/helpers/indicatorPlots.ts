import { expect } from 'vitest';
import type { IndicatorFrame } from '../../src/features/chart/engine/indicators/indicatorFrame';

/** A double carries about fifteen digits, so a hand-computed fraction is compared to twelve of them. */
const FRACTION_DIGITS = 12;

/** One plot of every bar in a frame, in bar order. */
export function plotValues(frame: IndicatorFrame, plotIndex: number): readonly (number | null)[] {
  return frame.bars.map((frameBar) => frameBar.values[plotIndex]);
}

/** Compares a plot bar by bar: numbers to twelve places, and a gap where the plot breaks. */
export function expectPlot(actual: readonly (number | null)[], expected: readonly (number | null)[]): void {
  expect(actual).toHaveLength(expected.length);
  for (const [index, wanted] of expected.entries()) {
    if (wanted === null) {
      expect(actual[index]).toBeNull();
    } else {
      expect(actual[index]).toBeCloseTo(wanted, FRACTION_DIGITS);
    }
  }
}
