import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import {
  fibLevelTextPartsOf,
  nearFibLevelSegments,
  paintFibLevelSegments,
  type FibBandColorSide,
  type FibLevelInteraction,
  type FibLevelTextPart,
  type FibSegmentsOptions,
  type PaneFibSegmentLevel,
} from './fibLevelSegments';
import {
  FIB_LEVEL_TEXT_DEFAULTS,
  type FibLabelSettings,
  type FibLevelSettings,
  type FibLevelTextSettings,
} from './fibLevels';

/**
 * The horizontal levels one Fibonacci drawing paints between its two ends: the band between each two
 * neighbouring levels, the level lines with the label each line carries, and the hit test that selects a
 * drawing by one of its level lines or by one of its shaded bands. A horizontal level is the level painter's
 * straight segment, so this module turns the span a drawing measures between into those segments.
 */

/** One level of a Fibonacci drawing as the pane places it: its row's id, ratio, colour, own text, price and row. */
export interface PaneFibLevel {
  /** The id of the row the level comes from, which names the setting its text is stored under. */
  readonly id: string;
  readonly value: number;
  readonly color: string;
  readonly text?: string;
  readonly price: number;
  readonly y: number;
}

/** The stretch the levels span, in pane CSS px, and which of its sides reaches a pane edge. */
export interface FibLevelSpan {
  readonly fromX: number;
  readonly toX: number;
  /** Whether the levels reach the pane's left edge, where a left label then sits inside the pane. */
  readonly extendLeft: boolean;
  readonly extendRight: boolean;
}

/**
 * Everything a paint and a hit test of the levels read: the stretch they span, the stroke they share, how
 * solidly the bands between them are shaded, what their labels and own texts write and the decimals prices
 * are written at.
 */
export interface FibLevelsOptions {
  readonly span: FibLevelSpan;
  readonly stroke: FibLevelSettings['stroke'];
  readonly bandOpacityPercent: number;
  readonly labels: FibLabelSettings;
  readonly levelText?: FibLevelTextSettings;
  /** The decimals the labels write their prices at. */
  readonly digits?: number;
  /** The selected drawing's hovered level and the text its editor holds. */
  readonly interaction?: FibLevelInteraction;
}

/** The band between two neighbouring horizontal levels takes the higher ratio's colour. */
const HORIZONTAL_BAND_COLOR_SIDE: FibBandColorSide = 'higher';

/**
 * Paints one Fibonacci drawing's levels across the stretch `options.span` names: the bands between
 * neighbouring levels first, then the level lines, then the label every line carries.
 */
export function paintFibLevels(
  target: ChartDrawingPaintTarget,
  levels: readonly PaneFibLevel[],
  options: FibLevelsOptions,
): void {
  paintFibLevelSegments(target, segmentLevelsOf(levels, options.span), segmentOptionsOf(options));
}

/**
 * Whether a pane point selects a Fibonacci drawing by its levels: within the shared tolerance of one of its
 * level lines, or inside one of the bands those levels shade.
 */
export function nearFibLevels(
  x: number,
  y: number,
  levels: readonly PaneFibLevel[],
  options: FibLevelsOptions,
): boolean {
  return nearFibLevelSegments(x, y, segmentLevelsOf(levels, options.span), segmentOptionsOf(options));
}

/** Every shown level as the pointer sees it: its line, its own text or cue box and the text it holds. */
export function fibLevelTextParts(levels: readonly PaneFibLevel[], options: FibLevelsOptions): FibLevelTextPart[] {
  return fibLevelTextPartsOf(segmentLevelsOf(levels, options.span), segmentOptionsOf(options));
}

/** Each horizontal level as the straight pane segment its stretch runs: its row across the span. */
function segmentLevelsOf(levels: readonly PaneFibLevel[], span: FibLevelSpan): PaneFibSegmentLevel[] {
  return levels.map((level) => ({
    id: level.id,
    value: level.value,
    color: level.color,
    text: level.text ?? '',
    price: level.price,
    segment: { x1: span.fromX, y1: level.y, x2: span.toX, y2: level.y },
  }));
}

/** The painter's options for the stretch a horizontal drawing spans. */
function segmentOptionsOf(options: FibLevelsOptions): FibSegmentsOptions {
  return {
    stroke: options.stroke,
    bandOpacityPercent: options.bandOpacityPercent,
    labels: options.labels,
    levelText: options.levelText ?? FIB_LEVEL_TEXT_DEFAULTS,
    digits: options.digits,
    interaction: options.interaction,
    bandColorSide: HORIZONTAL_BAND_COLOR_SIDE,
    extendLeft: options.span.extendLeft,
    extendRight: options.span.extendRight,
  };
}
