import { expect } from '@playwright/test';

/** The width every level row of a Fibonacci tool draws its line at by default, in pane CSS px. */
const DEFAULT_LEVEL_WIDTH_PX = 2;

/** The line style every level row of a Fibonacci tool draws by default. */
const DEFAULT_LEVEL_STYLE = 'solid';

/** The line one level row draws: its width in pane CSS px and the dash pattern it uses. */
interface FibLevelStroke {
  readonly width: number;
  readonly style: string;
}

/** The trend line a Fibonacci tool's settings record carries. */
interface FibTrendLine {
  readonly visible: boolean;
  readonly color: string;
  readonly width: number;
  readonly style: string;
}

/** The style a Fibonacci tool's settings record resolves to: its level rows, its trend line and its bands. */
interface FibStyleReadout {
  readonly levels: ReadonlyArray<{ readonly stroke: FibLevelStroke }>;
  readonly trendLine: FibTrendLine;
  readonly bandOpacityPercent: number;
}

/**
 * Checks the style a Fibonacci tool resolves to by default: every level row two px solid, the trend line the
 * caller names and its bands at the strength the caller names.
 */
export function expectFibStyleDefaults(
  settings: FibStyleReadout,
  expectedTrendLine: FibTrendLine,
  expectedBandOpacityPercent: number,
): void {
  expect(settings.levels.every((level) => level.stroke.width === DEFAULT_LEVEL_WIDTH_PX)).toBe(true);
  expect(settings.levels.every((level) => level.stroke.style === DEFAULT_LEVEL_STYLE)).toBe(true);
  expect(settings.trendLine).toEqual(expectedTrendLine);
  expect(settings.bandOpacityPercent).toBe(expectedBandOpacityPercent);
}
