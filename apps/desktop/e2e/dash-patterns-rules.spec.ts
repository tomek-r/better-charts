import { expect, test } from '@playwright/test';
import { dashRuns } from '../src/shared/canvas/dashPatterns';

/**
 * The runs a line is painted in: the rhythm of the dash pattern along the line, its rounding to whole
 * device pixels at the pixel ratio, the clipping of the run that reaches the end of the line, and the one
 * run of a solid line. Pure Node spec (no page): the exported function is called directly.
 */

/** One line length, dash pattern and pixel ratio with the runs the painter steps through. */
interface DashRunCase {
  readonly scenario: string;
  readonly length: number;
  readonly pattern: readonly number[] | undefined;
  readonly ratio: number;
  readonly runs: ReadonlyArray<{ start: number; run: number }>;
}

/** The runs of each case, worked out by hand from the steps dashRuns takes along the line. */
const DASH_RUN_CASES: readonly DashRunCase[] = [
  {
    scenario: 'a solid line is one run of the whole length',
    length: 24,
    pattern: undefined,
    ratio: 2,
    runs: [{ start: 0, run: 24 }],
  },
  {
    scenario: 'two periods of a 6 on, 6 off dash paint one run per period',
    length: 24,
    pattern: [6, 6],
    ratio: 1,
    runs: [
      { start: 0, run: 6 },
      { start: 12, run: 6 },
    ],
  },
  {
    scenario: 'a line one period long stops at its end instead of painting an empty run',
    length: 12,
    pattern: [6, 6],
    ratio: 1,
    runs: [{ start: 0, run: 6 }],
  },
  {
    scenario: 'a line of no length is painted in no runs',
    length: 0,
    pattern: [6, 6],
    ratio: 1,
    runs: [],
  },
  {
    scenario: 'the run reaching past the end is clipped to the length left to paint',
    length: 10,
    pattern: [6, 3],
    ratio: 1,
    runs: [
      { start: 0, run: 6 },
      { start: 9, run: 1 },
    ],
  },
  {
    scenario: 'a pixel ratio of two doubles the dash and the gap in device pixels',
    length: 24,
    pattern: [6, 6],
    ratio: 2,
    runs: [{ start: 0, run: 12 }],
  },
  {
    scenario: 'a 1 on, 4 off dot pattern paints a dot every 5 px',
    length: 10,
    pattern: [1, 4],
    ratio: 1,
    runs: [
      { start: 0, run: 1 },
      { start: 5, run: 1 },
    ],
  },
  {
    scenario: 'a dot whose rounded device width is zero still paints one pixel',
    length: 2,
    pattern: [1, 4],
    ratio: 0.4,
    runs: [{ start: 0, run: 1 }],
  },
];

DASH_RUN_CASES.forEach(({ scenario, length, pattern, ratio, runs }) => {
  test(`dashRuns paints ${scenario}`, () => {
    expect(dashRuns(length, pattern, ratio)).toEqual(runs);
  });
});
