import { darkPalette, lightPalette, palette } from '../../../../shared/theme/palette';

export const STATUS_LINE_TITLE_FORMATS = ['name', 'symbol', 'symbolAndName'] as const;

export type StatusLineTitleFormat = (typeof STATUS_LINE_TITLE_FORMATS)[number];

export interface ChartStatusLineAppearance {
  readonly title: boolean;
  readonly titleFormat: StatusLineTitleFormat;
  readonly marketStatus: boolean;
  readonly chartValues: boolean;
  readonly barChange: boolean;
  readonly volume: boolean;
  readonly lastDayChange: boolean;
  readonly indicatorTitles: boolean;
  readonly indicatorInputs: boolean;
  readonly indicatorValues: boolean;
  /** Whether the indicator rows are collapsed to their count, as the legend's chevron last set. */
  readonly indicatorLegendCollapsed: boolean;
  readonly background: { visible: boolean; color: string };
}

const LEGACY_DARK_STATUS_LINE_BACKGROUND = '#131722b3';

const THEME_STATUS_LINE_BACKGROUNDS: ReadonlySet<string> = new Set([
  LEGACY_DARK_STATUS_LINE_BACKGROUND,
  darkPalette.overlay.toLowerCase(),
  lightPalette.overlay.toLowerCase(),
]);

/** Adapts built-in theme status-line backgrounds (including legacy dark hex) to the active theme palette. */
export function resolveStatusLineBackgroundColor(color: string): string {
  return THEME_STATUS_LINE_BACKGROUNDS.has(color.trim().toLowerCase()) ? palette.overlay : color;
}

/** Returns the default status-line appearance resolved against the active theme palette. */
export function defaultStatusLineAppearance(): ChartStatusLineAppearance {
  return {
    title: true,
    titleFormat: 'symbol',
    marketStatus: true,
    chartValues: true,
    barChange: true,
    volume: true,
    lastDayChange: true,
    indicatorTitles: true,
    indicatorInputs: true,
    indicatorValues: true,
    indicatorLegendCollapsed: false,
    // Bars and footprint cells run under the line, so the background keeps the values readable.
    background: { visible: true, color: palette.overlay },
  };
}

export const DEFAULT_STATUS_LINE_APPEARANCE: ChartStatusLineAppearance = defaultStatusLineAppearance();

export function statusLineTitle(
  format: StatusLineTitleFormat,
  symbol: string,
  description: string | undefined,
): string {
  if (format === 'name') {
    return description ?? symbol;
  }
  if (format === 'symbolAndName') {
    return description === undefined ? symbol : `${symbol} · ${description}`;
  }
  return symbol;
}
