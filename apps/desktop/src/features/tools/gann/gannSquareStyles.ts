import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type {
  SettingStyleDefinition,
  SettingStyleLevel,
  SettingStyleLine,
} from '../../chart/engine/settings/settingStyles';
import { lineStyleDef, readLineStyle, type LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  FIB_BACKGROUND_DEFAULTS,
  fibBackgroundStyle,
  readFibLevelSettings,
  type FibLevelSettings,
} from '../fibonacci/fibLevels';
import { GANN_SQUARE_DIVISIONS } from './gannSquareGeometry';

/**
 * The rows the Style tab of a Gann square lists: one per level of its grid, per fan line out of its start
 * corner and per arc centred on it, each with its own switch, colour and width, and the strength of the rings
 * the arcs fill behind them. The reader turns a drawing's stored values into what its paint draws with.
 */

/** The thickness every line and every arc of the figure draws in, in pane CSS px. */
const LINE_WIDTH = 2;

/** The colours the grid's levels start in, from the start corner to the end corner they count towards. */
const LEVEL_COLORS = ['#808080', '#ff9800', '#00bcd4', '#4caf50', '#089981', '#808080'] as const;

/** The thickness and the dash pattern one row of the figure draws its line in. */
export type GannSquareStroke = FibLevelSettings['stroke'];

/** One row the figure lists in its Style tab: the id it stores under, its title, its colour and its switch. */
interface GannSquareLineRow {
  readonly id: string;
  readonly title: string;
  readonly color: string;
  readonly visible: boolean;
}

/** One grid level row: the level of the side it stands at, over the divisions the side is cut into. */
export interface GannSquareLevelRow extends GannSquareLineRow {
  readonly level: number;
}

/** One fan line or arc row: the ratio it draws, as a numerator over a denominator. */
export interface GannSquareRatioRow extends GannSquareLineRow {
  readonly numerator: number;
  readonly denominator: number;
}

/** One ratio the figure draws, as its row declares it before the kind of row names it. */
interface GannSquareRatio {
  readonly numerator: number;
  readonly denominator: number;
  readonly color: string;
  readonly visible: boolean;
}

/** The grid levels the figure lists: one row per division of its side, all of them shown. */
export const GANN_SQUARE_LEVEL_ROWS: readonly GannSquareLevelRow[] = LEVEL_COLORS.map((color, level) => ({
  id: `level${level}of${GANN_SQUARE_DIVISIONS}`,
  title: `${level}/${GANN_SQUARE_DIVISIONS}`,
  color,
  visible: true,
  level,
}));

/** The fan lines the figure draws, in the order the Style tab lists them: only three are shown by default. */
const FAN_RATIOS: readonly GannSquareRatio[] = [
  { numerator: 8, denominator: 1, color: '#b39ddb', visible: false },
  { numerator: 5, denominator: 1, color: '#f23645', visible: false },
  { numerator: 4, denominator: 1, color: '#808080', visible: false },
  { numerator: 3, denominator: 1, color: '#ff9800', visible: false },
  { numerator: 2, denominator: 1, color: '#00bcd4', visible: true },
  { numerator: 1, denominator: 1, color: '#4caf50', visible: true },
  { numerator: 1, denominator: 2, color: '#089981', visible: true },
  { numerator: 1, denominator: 3, color: '#089981', visible: false },
  { numerator: 1, denominator: 4, color: '#2962ff', visible: false },
  { numerator: 1, denominator: 5, color: '#9575cd', visible: false },
  { numerator: 1, denominator: 8, color: '#b39ddb', visible: false },
];

/**
 * The arcs the figure draws, in the order the Style tab lists them: every one shown, and each reaching
 * further from the start corner than the row before it, which is the order their rings nest in.
 */
const ARC_RATIOS: readonly GannSquareRatio[] = [
  { numerator: 1, denominator: 0, color: '#ff9800', visible: true },
  { numerator: 1, denominator: 1, color: '#ff9800', visible: true },
  { numerator: 1.5, denominator: 0, color: '#ff9800', visible: true },
  { numerator: 2, denominator: 0, color: '#00bcd4', visible: true },
  { numerator: 2, denominator: 1, color: '#00bcd4', visible: true },
  { numerator: 3, denominator: 0, color: '#4caf50', visible: true },
  { numerator: 3, denominator: 1, color: '#4caf50', visible: true },
  { numerator: 4, denominator: 0, color: '#089981', visible: true },
  { numerator: 4, denominator: 1, color: '#089981', visible: true },
  { numerator: 5, denominator: 0, color: '#2962ff', visible: true },
  { numerator: 5, denominator: 1, color: '#2962ff', visible: true },
];

/** The rows of one kind of ratio: each stores under the name of its kind and the ratio it draws. */
function ratioRowsOf(kind: 'arc' | 'fan', ratios: readonly GannSquareRatio[]): GannSquareRatioRow[] {
  return ratios.map((ratio) => ({
    ...ratio,
    id: `${kind}${ratio.numerator}of${ratio.denominator}`,
    title: `${ratio.numerator}/${ratio.denominator}`,
  }));
}

/** The fan lines a Gann square draws, in the order its Style tab lists them. */
export const GANN_SQUARE_FAN_ROWS: readonly GannSquareRatioRow[] = ratioRowsOf('fan', FAN_RATIOS);

/** The arcs a Gann square draws, in the order its Style tab lists them. */
export const GANN_SQUARE_ARC_ROWS: readonly GannSquareRatioRow[] = ratioRowsOf('arc', ARC_RATIOS);

/** One row of the figure as the line row the Style tab lists it as: its switch, colour and solid stroke. */
function figureLineStyleOf(row: GannSquareLineRow): SettingStyleLine {
  return lineStyleDef(row.id, row.title, {
    visible: row.visible,
    color: row.color,
    width: LINE_WIDTH,
    style: 'solid',
  });
}

/** The grid levels a Gann square lists. */
export const GANN_SQUARE_LEVEL_STYLES: readonly SettingStyleLine[] = GANN_SQUARE_LEVEL_ROWS.map(figureLineStyleOf);

/** The fan lines a Gann square lists. */
export const GANN_SQUARE_FAN_STYLES: readonly SettingStyleLine[] = GANN_SQUARE_FAN_ROWS.map(figureLineStyleOf);

/** The arcs a Gann square lists. */
export const GANN_SQUARE_ARC_STYLES: readonly SettingStyleLine[] = GANN_SQUARE_ARC_ROWS.map(figureLineStyleOf);

/** The Style tab of a Gann square: its grid, its fan lines, its arcs and the rings behind the arcs. */
export const GANN_SQUARE_STYLES: readonly SettingStyleDefinition[] = [
  ...GANN_SQUARE_LEVEL_STYLES,
  ...GANN_SQUARE_FAN_STYLES,
  ...GANN_SQUARE_ARC_STYLES,
  fibBackgroundStyle(FIB_BACKGROUND_DEFAULTS),
];

/** One shown level of the grid: the share of the side it stands at, its colour and its stroke. */
export interface GannSquareLevel {
  readonly share: number;
  readonly color: string;
  readonly stroke: GannSquareStroke;
}

/** One shown fan line or arc: the ratio it draws, its colour and its stroke. */
export interface GannSquareRatioLine {
  readonly numerator: number;
  readonly denominator: number;
  readonly color: string;
  readonly stroke: GannSquareStroke;
}

/** What one Gann square paints and hit-tests with, read from the drawing's stored values. */
export interface GannSquareSettings {
  readonly levels: readonly GannSquareLevel[];
  readonly fans: readonly GannSquareRatioLine[];
  readonly arcs: readonly GannSquareRatioLine[];
  readonly ringOpacityPercent: number;
}

/** The level rows a Gann square declares none of: every row of the figure strokes a line of its own. */
const NO_LEVEL_ROWS: readonly SettingStyleLevel[] = [];

/** The stored values of one Gann square as a paint and a hit test read them. */
export function readGannSquareSettings(settings: SettingValues): GannSquareSettings {
  return {
    levels: shownOf(settings, GANN_SQUARE_LEVEL_ROWS, levelOfRow),
    fans: shownOf(settings, GANN_SQUARE_FAN_ROWS, ratioLineOfRow),
    arcs: shownOf(settings, GANN_SQUARE_ARC_ROWS, ratioLineOfRow),
    ringOpacityPercent: readFibLevelSettings(settings, NO_LEVEL_ROWS).bandOpacityPercent,
  };
}

/**
 * The rows of one kind the drawing shows, each read as what a paint draws of it, in the order the Style
 * tab lists them. A row switched off in the Style tab draws nothing and is left out.
 */
function shownOf<TRow extends GannSquareLineRow, TShown>(
  settings: SettingValues,
  rows: readonly TRow[],
  readRow: (row: TRow, line: LineDrawStyle) => TShown,
): TShown[] {
  const shown: TShown[] = [];
  for (const row of rows) {
    const line = readLineStyle(settings, row.id);
    if (line.visible) {
      shown.push(readRow(row, line));
    }
  }
  return shown;
}

/** One level row read as what a paint draws of it: its share of the side, its colour and its stroke. */
function levelOfRow(row: GannSquareLevelRow, line: LineDrawStyle): GannSquareLevel {
  return { share: row.level / GANN_SQUARE_DIVISIONS, color: line.color, stroke: strokeOf(line) };
}

/** One fan line or arc row read as what a paint draws of it: its ratio, its colour and its stroke. */
function ratioLineOfRow(row: GannSquareRatioRow, line: LineDrawStyle): GannSquareRatioLine {
  return { numerator: row.numerator, denominator: row.denominator, color: line.color, stroke: strokeOf(line) };
}

/** The thickness and the dash pattern one row's stored line values declare. */
function strokeOf(line: LineDrawStyle): GannSquareStroke {
  return { width: line.width, style: line.style };
}
