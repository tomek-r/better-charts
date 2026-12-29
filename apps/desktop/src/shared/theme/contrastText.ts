import { parseHexColor } from './hexColor';

/** Text inks for solid coloured badges/pills: white on default fills, dark ink on very bright custom fills. */
const LIGHT_TEXT = '#ffffff';
const DARK_TEXT = '#0b1120';
/** Perceived brightness (0..1) at which a fill takes dark ink instead of white. */
const DARK_TEXT_BRIGHTNESS = 0.68;
const RED_WEIGHT = 0.299;
const GREEN_WEIGHT = 0.587;
const BLUE_WEIGHT = 0.114;
const MAX_CHANNEL = 255;

/**
 * The readable text colour for a solid fill `backColor`: white on saturated and dark fills (including blue,
 * red, teal and amber badges in both themes), and dark ink only when `backColor` is bright enough to wash
 * white out. Non-hex fills keep white.
 */
export function contrastTextColor(backColor: string): string {
  const parsed = parseHexColor(backColor);
  if (parsed === undefined) {
    return LIGHT_TEXT;
  }
  const brightness = (RED_WEIGHT * parsed.red + GREEN_WEIGHT * parsed.green + BLUE_WEIGHT * parsed.blue) / MAX_CHANNEL;
  return brightness >= DARK_TEXT_BRIGHTNESS ? DARK_TEXT : LIGHT_TEXT;
}
