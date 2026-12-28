import { formatHexColor, opaqueHexColor, parseHexColor } from '../../../../shared/theme/hexColor';
import { darkPalette, lightPalette, palette } from '../../../../shared/theme/palette';

const OPAQUE_ALPHA = 255;
/** Minimum WCAG contrast ratio before an OHLC legend value color falls back to a readable alternative. */
const MIN_LEGEND_CONTRAST = 2.0;
/** Higher contrast bar for inheriting the legend's label color so muted labels upgrade on opposite custom canvases. */
const MIN_FALLBACK_LABEL_CONTRAST = 3.0;
/** Resolved colour pairs kept before the memo is dropped; the status line asks a handful per tick. */
const READABLE_COLOR_CACHE_LIMIT = 128;
/** Separates the memo key's parts; no colour or palette value contains it. */
const CACHE_KEY_SEPARATOR = '\0';

/** Resolved readable-colour answers keyed by every input the contrast rules read, theme label included. */
const readableColorCache = new Map<string, string | null>();

/** Alpha-blends a hex color over an opaque hex background, returning an opaque `#rrggbb` string. */
function compositeHexOver(foreground: string, background: string): string | undefined {
  const fg = parseHexColor(foreground);
  const bg = parseHexColor(background);
  if (fg === undefined || bg === undefined) {
    return undefined;
  }
  const alpha = fg.alpha / OPAQUE_ALPHA;
  const blend = (front: number, back: number) => Math.round(front * alpha + back * (1 - alpha));
  return formatHexColor({
    red: blend(fg.red, bg.red),
    green: blend(fg.green, bg.green),
    blue: blend(fg.blue, bg.blue),
    alpha: OPAQUE_ALPHA,
  });
}

function channelLuminance(byte: number): number {
  const normalized = byte / OPAQUE_ALPHA;
  return normalized <= 0.04045 ? normalized / 12.92 : Math.pow((normalized + 0.055) / 1.055, 2.4);
}

/** WCAG 2.x sRGB relative luminance for an opaque hex color. */
function relativeLuminance(hex: string): number {
  const parsed = parseHexColor(hex);
  if (parsed === undefined) {
    return 0;
  }
  return (
    0.2126 * channelLuminance(parsed.red) +
    0.7152 * channelLuminance(parsed.green) +
    0.0722 * channelLuminance(parsed.blue)
  );
}

function hexContrastRatio(first: string, second: string): number {
  const l1 = relativeLuminance(first);
  const l2 = relativeLuminance(second);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function isReadableOn(color: string, background: string, minContrast = MIN_LEGEND_CONTRAST): boolean {
  const composited = compositeHexOver(color, background);
  return composited !== undefined && hexContrastRatio(composited, background) >= minContrast;
}

/**
 * Resolves the opaque background sitting behind the OHLC legend: the chart canvas background
 * composited over the theme surface, then the status-line background pill when visible.
 */
export function effectiveLegendBackground(
  canvasBackground: string,
  statusLineBackground: { readonly visible: boolean; readonly color: string },
): string {
  const surface = opaqueHexColor(palette.surface) ?? palette.surface;
  const canvas = compositeHexOver(canvasBackground, surface) ?? surface;
  if (!statusLineBackground.visible) {
    return canvas;
  }
  return compositeHexOver(statusLineBackground.color, canvas) ?? canvas;
}

/**
 * Keeps readable OHLC legend colors untouched, and when a user-chosen bar/body color lacks contrast
 * against `background`, falls back to `fallbackColor` (e.g. a visible candle border), then to the
 * legend's inherited label color (`null`) when readable, or finally to the higher-contrast theme text.
 *
 * Every input is in the memo key, the active palette's label colour included, so a live tick reuses the
 * answer it already computed while a theme change recomputes it.
 */
export function readableLegendValueColor(
  valueColor: string | null,
  background: string,
  fallbackColor: string | null = null,
): string | null {
  const key = [valueColor ?? '', background, fallbackColor ?? '', palette.textLabel].join(CACHE_KEY_SEPARATOR);
  const cached = readableColorCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const resolved = resolveReadableLegendValueColor(valueColor, background, fallbackColor);
  if (readableColorCache.size >= READABLE_COLOR_CACHE_LIMIT) {
    readableColorCache.clear();
  }
  readableColorCache.set(key, resolved);
  return resolved;
}

function resolveReadableLegendValueColor(
  valueColor: string | null,
  background: string,
  fallbackColor: string | null,
): string | null {
  if (valueColor === null) {
    return null;
  }
  const compositedValue = compositeHexOver(valueColor, background);
  if (compositedValue === undefined) {
    return valueColor;
  }
  if (hexContrastRatio(compositedValue, background) >= MIN_LEGEND_CONTRAST) {
    return valueColor;
  }
  if (fallbackColor !== null && isReadableOn(fallbackColor, background)) {
    return fallbackColor;
  }
  if (isReadableOn(palette.textLabel, background, MIN_FALLBACK_LABEL_CONTRAST)) {
    return null;
  }
  const lightContrast = hexContrastRatio(lightPalette.text, background);
  const darkContrast = hexContrastRatio(darkPalette.text, background);
  return lightContrast >= darkContrast ? lightPalette.text : darkPalette.text;
}
