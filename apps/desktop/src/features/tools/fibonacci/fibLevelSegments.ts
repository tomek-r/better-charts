import { withOpacityPercent } from '../../../shared/theme/hexColor';
import { formatPointPrice } from '../../chart/engine/drawings/drawingRecord';
import { measureTextWidth } from '../../chart/engine/text/textMeasure';
import type { ChartDrawingPaintTarget } from '../../chart/engine/tools/toolContract';
import { ADD_TEXT_CUE, drawCrispOrthogonalLine, drawFillPolygon, drawStyledSegment } from '../geometry/canvasDraw';
import {
  distanceToSegment,
  nearSegment,
  pointInPolygon,
  type PanePoint,
  type PaneSegment,
} from '../geometry/lineGeometry';
import type { LineDrawStyle } from '../geometry/lineSettingsSchemas';
import {
  FIB_LEVEL_TEXT_DEFAULTS,
  fibLevelLabel,
  fibLevelTextKey,
  type FibLabelSettings,
  type FibLevelSettings,
  type FibLevelTextSettings,
} from './fibLevels';
import {
  levelTextBoxHolds,
  levelTextBoxOf,
  levelTextPlacementOf,
  lineRunsAroundGaps,
  textIsWritten,
  type LevelTextBox,
  type LineGap,
  type PlacedLevelText,
} from './fibLevelText';

/**
 * The straight levels one Fibonacci drawing paints: the band between each two neighbouring levels, the
 * level lines with the label and own text each line carries, and the hit test that selects a drawing by
 * one of its level lines or by one of its shaded bands. The levels arrive ascending by ratio, as the
 * settings reader returns them; the caller names which of two neighbours lends a band its colour.
 */

/** The font every level label and text is written in: regular weight, upright, in the app's own text family. */
const LABEL_FONT_WEIGHT = '400';
const LABEL_FONT_FAMILY = 'system-ui, sans-serif';

/** Which of two neighbouring levels lends its colour to the band between them. */
export type FibBandColorSide = 'lower' | 'higher';

/** How the band between two neighbouring levels is shaded: how solidly, and which neighbour lends its colour. */
export interface FibBandOptions {
  readonly bandOpacityPercent: number;
  readonly bandColorSide: FibBandColorSide;
}

/** One level as the pane places it: its row's id, ratio, colour, own text, price and pane segment. */
export interface PaneFibSegmentLevel {
  /** The id of the row the level comes from, which names the setting its text is stored under. */
  readonly id: string;
  readonly value: number;
  readonly color: string;
  readonly text?: string;
  /** The price the label writes; a level without one labels its ratio alone. */
  readonly price?: number;
  readonly segment: PaneSegment;
}

/** What a paint reads of the drawing's selection, the level the pointer rests on and the text the editor holds. */
export interface FibLevelInteraction {
  readonly selected: boolean;
  readonly hoveredLevelId?: string;
  readonly isEditingTextKey?: (textKey: string) => boolean;
}

/**
 * Everything a paint and a hit test of the levels read: the stroke they share, how solidly the bands
 * between them are shaded, what their labels and own texts write, the decimals prices are written at,
 * the neighbour whose colour fills a band, whether the levels reach the pane's edges and the interaction
 * the hover cue and the editor need.
 */
export interface FibSegmentsOptions extends FibBandOptions {
  readonly stroke: FibLevelSettings['stroke'];
  readonly labels: FibLabelSettings;
  readonly levelText?: FibLevelTextSettings;
  /** The decimals the labels write their prices at. */
  readonly digits?: number;
  /** Whether the levels reach the pane's left edge, where a left label then sits inside the pane. */
  readonly extendLeft: boolean;
  readonly extendRight: boolean;
  /** The selected drawing's hovered level and the text its editor holds. */
  readonly interaction?: FibLevelInteraction;
}

/** One band between two neighbouring levels: the region it fills and the colour it fills it in. */
export interface FibLevelBand {
  readonly quad: readonly PanePoint[];
  readonly color: string;
}

/** One shown level as the pointer sees it: its line, its own text or cue box and the text it holds. */
export interface FibLevelTextPart {
  readonly levelId: string;
  readonly textKey: string;
  readonly storedText: string;
  readonly isCue: boolean;
  readonly segment: PaneSegment;
  readonly box: LevelTextBox | null;
}

/** One level ready to paint: its segment, its colour, the texts it writes and the gaps they cut in its line. */
interface SegmentPaint {
  readonly levelId: string;
  readonly textKey: string;
  readonly storedText: string;
  readonly segment: PaneSegment;
  readonly color: string;
  readonly labelText: string;
  readonly label: PlacedLevelText;
  readonly writtenText: string;
  readonly isCue: boolean;
  readonly text: PlacedLevelText | null;
  readonly textBox: LevelTextBox | null;
  readonly lineGaps: readonly LineGap[];
}

/** How wide one text measures in the label font a level is written in, in pane CSS px. */
type FibTextWidthOf = (text: string) => number;

/**
 * Paints one Fibonacci drawing's levels: the bands between neighbouring levels first, then the level
 * lines, then the label and own text every line carries.
 */
export function paintFibLevelSegments(
  target: ChartDrawingPaintTarget,
  levels: readonly PaneFibSegmentLevel[],
  options: FibSegmentsOptions,
): void {
  const placeable = placeableLevelsOf(levels);
  if (placeable.length === 0) {
    return;
  }
  for (const band of fibBandsOf(placeable, options)) {
    drawFillPolygon(target.context, band.quad, band.color);
  }
  const textWidthOf = canvasTextWidthOf(target.context, options.labels.fontSize);
  const paints = levelPaintsOf(placeable, options, textWidthOf);
  for (const paint of paints) {
    paintLevelLine(target, paint, options);
  }
  paintLevelTexts(target.context, paints, options);
}

/** Paints one level's line in its colour and the shared stroke. */
export function paintFibLevelSegment(
  target: ChartDrawingPaintTarget,
  segment: PaneSegment,
  color: string,
  stroke: FibLevelSettings['stroke'],
): void {
  paintLineRun(target, segment, lineStyleOf(color, stroke));
}

/**
 * Whether a pane point selects a Fibonacci drawing by its levels: within the shared tolerance of one of
 * its level lines, or inside one of the bands those levels shade.
 */
export function nearFibLevelSegments(
  x: number,
  y: number,
  levels: readonly PaneFibSegmentLevel[],
  options: FibBandOptions,
): boolean {
  const placeable = placeableLevelsOf(levels);
  if (placeable.some((level) => nearSegment(x, y, level.segment))) {
    return true;
  }
  return fibBandsOf(placeable, options).some((band) => pointInPolygon(x, y, band.quad));
}

/** Every placeable level's own text or cue box, measured in the label font the paint uses. */
export function fibLevelTextPartsOf(
  levels: readonly PaneFibSegmentLevel[],
  options: FibSegmentsOptions,
): FibLevelTextPart[] {
  const levelText = options.levelText ?? FIB_LEVEL_TEXT_DEFAULTS;
  const cueText = levelText.showText ? ADD_TEXT_CUE : null;
  const textWidthOf = documentTextWidthOf(options.labels.fontSize);
  return placeableLevelsOf(levels).map((level) => {
    const paint = segmentPaintOf(level, options, cueText, textWidthOf);
    return {
      levelId: paint.levelId,
      textKey: paint.textKey,
      storedText: paint.storedText,
      isCue: paint.isCue,
      segment: paint.segment,
      box: paint.textBox,
    };
  });
}

/** The level whose line is near the pointer or whose text box holds it; the nearest line wins. */
export function hoveredFibLevelPartAt(
  x: number,
  y: number,
  parts: readonly FibLevelTextPart[],
): FibLevelTextPart | null {
  return nearestPartAt(x, y, parts, (part) => {
    const inBox = part.box !== null && levelTextBoxHolds(part.box, x, y);
    return inBox || nearSegment(x, y, part.segment);
  });
}

/** The painted level text whose box holds the pointer, nearest its line where several do. */
export function paintedFibLevelTextPartAt(
  x: number,
  y: number,
  parts: readonly FibLevelTextPart[],
): FibLevelTextPart | null {
  return nearestPartAt(x, y, parts, (part) => !part.isCue && part.box !== null && levelTextBoxHolds(part.box, x, y));
}

/** The candidate part whose line stands nearest the pointer, or null while none is a candidate. */
function nearestPartAt(
  x: number,
  y: number,
  parts: readonly FibLevelTextPart[],
  isCandidate: (part: FibLevelTextPart) => boolean,
): FibLevelTextPart | null {
  let nearest: { readonly part: FibLevelTextPart; readonly distance: number } | null = null;
  for (const part of parts) {
    if (!isCandidate(part)) {
      continue;
    }
    const { x1, y1, x2, y2 } = part.segment;
    const distance = distanceToSegment(x, y, x1, y1, x2, y2);
    if (nearest === null || distance < nearest.distance) {
      nearest = { part, distance };
    }
  }
  return nearest?.part ?? null;
}

/** The levels the pane can place; a level it cannot place has no segment to draw a line or a band on. */
function placeableLevelsOf(levels: readonly PaneFibSegmentLevel[]): PaneFibSegmentLevel[] {
  return levels.filter((level) => segmentIsFinite(level.segment));
}

/** Whether every coordinate of a segment is a number the pane can paint. */
function segmentIsFinite(segment: PaneSegment): boolean {
  return [segment.x1, segment.y1, segment.x2, segment.y2].every(Number.isFinite);
}

/**
 * The bands between the neighbouring placeable levels, each filled in the colour of the neighbour
 * `bandColorSide` names at the band's opacity; a band with no opacity to shade it is left out, so only a
 * painted band is hit.
 */
export function fibBandsOf(levels: readonly PaneFibSegmentLevel[], options: FibBandOptions): FibLevelBand[] {
  const { bandOpacityPercent } = options;
  if (bandOpacityPercent <= 0) {
    return [];
  }
  const bands: FibLevelBand[] = [];
  for (let index = 0; index + 1 < levels.length; index += 1) {
    const first = levels[index];
    const second = levels[index + 1];
    bands.push({
      quad: bandQuadOf(first.segment, second.segment),
      color: withOpacityPercent(bandColorOf(options.bandColorSide, first, second), bandOpacityPercent),
    });
  }
  return bands;
}

/** The colour the band between two neighbours fills in: the higher ratio's when asked, the lower's otherwise. */
function bandColorOf(side: FibBandColorSide, first: PaneFibSegmentLevel, second: PaneFibSegmentLevel): string {
  return side === 'higher' ? second.color : first.color;
}

/** The quad a band fills: the two neighbours' own ends, so it spans the stretch both lines cover. */
function bandQuadOf(first: PaneSegment, second: PaneSegment): PanePoint[] {
  return [
    { x: first.x1, y: first.y1 },
    { x: first.x2, y: first.y2 },
    { x: second.x2, y: second.y2 },
    { x: second.x1, y: second.y1 },
  ];
}

/** Every placeable level's paint plan, measured so a line can be cut before any line or text is drawn. */
function levelPaintsOf(
  levels: readonly PaneFibSegmentLevel[],
  options: FibSegmentsOptions,
  textWidthOf: FibTextWidthOf,
): SegmentPaint[] {
  return levels.map((level) => segmentPaintOf(level, options, cueTextOf(level, options.interaction), textWidthOf));
}

/** A width measurer that reads each text off the paint's own canvas, its label font set first. */
function canvasTextWidthOf(ctx: CanvasRenderingContext2D, fontSize: number): FibTextWidthOf {
  ctx.font = labelFontOf(fontSize);
  return (text) => ctx.measureText(text).width;
}

/** A width measurer that reads each text with the shared off-screen measurer, in the label font. */
function documentTextWidthOf(fontSize: number): FibTextWidthOf {
  const font = labelFontOf(fontSize);
  return (text) => measureTextWidth(text, font);
}

/** The cue a level offers while the selected pointer rests on it or while the editor holds its text. */
function cueTextOf(level: PaneFibSegmentLevel, interaction: FibLevelInteraction | undefined): string | null {
  const editing = interaction?.isEditingTextKey?.(fibLevelTextKey(level.id)) === true;
  const hovered = interaction?.selected === true && interaction.hoveredLevelId === level.id;
  return editing || hovered ? ADD_TEXT_CUE : null;
}

/** One level's paint plan, with its texts measured in the label font the paint writes them in. */
function segmentPaintOf(
  level: PaneFibSegmentLevel,
  options: FibSegmentsOptions,
  cueText: string | null,
  textWidthOf: FibTextWidthOf,
): SegmentPaint {
  const fontSize = options.labels.fontSize;
  const labelText = labelTextOf(level, options);
  const levelText = options.levelText ?? FIB_LEVEL_TEXT_DEFAULTS;
  const ownText = ownTextOf(level, levelText);
  const writtenText = writtenTextOf(ownText, levelText.showText ? cueText : null);
  const writtenWidth = textIsWritten(writtenText) ? textWidthOf(writtenText) : 0;
  const placement = levelTextPlacementOf({
    segment: level.segment,
    label: {
      text: labelText,
      width: textWidthOf(labelText),
      hAlign: options.labels.hAlign,
      vAlign: options.labels.vAlign,
    },
    text: {
      text: writtenText,
      width: writtenWidth,
      hAlign: levelText.hAlign,
      vAlign: levelText.vAlign,
    },
    extendLeft: options.extendLeft,
    extendRight: options.extendRight,
  });
  return {
    levelId: level.id,
    textKey: fibLevelTextKey(level.id),
    storedText: level.text ?? '',
    segment: level.segment,
    color: level.color,
    labelText,
    label: placement.label,
    writtenText,
    isCue: !textIsWritten(ownText) && textIsWritten(writtenText),
    text: placement.text,
    textBox: placement.text === null ? null : levelTextBoxOf(placement.text, writtenWidth, fontSize),
    lineGaps: placement.lineGaps,
  };
}

/** The text a level places on its line: its own while written, else the cue it offers, else nothing. */
function writtenTextOf(ownText: string, cueText: string | null): string {
  if (textIsWritten(ownText)) {
    return ownText;
  }
  return cueText ?? '';
}

/** The text one level's label writes: its ratio and price, or its ratio alone while it has no price. */
function labelTextOf(level: PaneFibSegmentLevel, options: FibSegmentsOptions): string {
  if (level.price === undefined) {
    return fibLevelLabel(level.value, '', withoutPrices(options.labels));
  }
  return fibLevelLabel(level.value, formatPointPrice(level.price, options.digits), options.labels);
}

/** The level's own text while its Text switch is on; switched off, it writes nothing and cuts no line. */
function ownTextOf(level: PaneFibSegmentLevel, levelText: FibLevelTextSettings): string {
  return levelText.showText ? (level.text ?? '') : '';
}

/** The label settings with their prices turned off, for a level that has no price to write. */
function withoutPrices(labels: FibLabelSettings): FibLabelSettings {
  return { ...labels, showPrices: false };
}

/** One level's line in its own colour and the shared stroke, cut where its label or text sits on it. */
function paintLevelLine(target: ChartDrawingPaintTarget, paint: SegmentPaint, options: FibSegmentsOptions): void {
  const style = lineStyleOf(paint.color, options.stroke);
  for (const run of lineRunsAroundGaps(paint.segment, paint.lineGaps)) {
    paintLineRun(target, run, style);
  }
}

/** A line style in one level's colour and the shared stroke, visible on its own. */
function lineStyleOf(color: string, stroke: FibLevelSettings['stroke']): LineDrawStyle {
  return { visible: true, color, width: stroke.width, style: stroke.style };
}

/** One run of a level line: crisp on the pane's axes, straight along its own slope anywhere else. */
function paintLineRun(target: ChartDrawingPaintTarget, run: PaneSegment, style: LineDrawStyle): void {
  if (run.y1 === run.y2) {
    drawCrispOrthogonalLine(target, 'horizontal', run.y1, run.x1, run.x2, style);
    return;
  }
  if (run.x1 === run.x2) {
    drawCrispOrthogonalLine(target, 'vertical', run.x1, run.y1, run.y2, style);
    return;
  }
  drawStyledSegment(target.context, run.x1, run.y1, run.x2, run.y2, style);
}

/** Writes every level's label and own text in the colour its level paints its line in, in the label font. */
function paintLevelTexts(
  ctx: CanvasRenderingContext2D,
  paints: readonly SegmentPaint[],
  options: FibSegmentsOptions,
): void {
  ctx.save();
  ctx.font = labelFontOf(options.labels.fontSize);
  for (const paint of paints) {
    paintPlacedText(ctx, paint.labelText, paint.label, paint.color);
    paintLevelOwnText(ctx, paint, options.interaction);
  }
  ctx.restore();
}

/** Writes one level's own text or hover cue, unless the editor holds it or the drawing is not offering its cue. */
function paintLevelOwnText(
  ctx: CanvasRenderingContext2D,
  paint: SegmentPaint,
  interaction: FibLevelInteraction | undefined,
): void {
  if (paint.text === null) {
    return;
  }
  if (interaction?.isEditingTextKey?.(paint.textKey) === true) {
    return;
  }
  const showsCue = interaction?.selected === true && interaction.hoveredLevelId === paint.levelId;
  if (paint.isCue && !showsCue) {
    return;
  }
  paintPlacedText(ctx, paint.writtenText, paint.text, paint.color);
}

/** One text at its placed anchor and alignment, in the given colour; an empty text paints nothing. */
function paintPlacedText(ctx: CanvasRenderingContext2D, text: string, placed: PlacedLevelText, color: string): void {
  if (!textIsWritten(text)) {
    return;
  }
  ctx.fillStyle = color;
  ctx.textAlign = placed.textAlign;
  ctx.textBaseline = placed.textBaseline;
  ctx.fillText(text, placed.x, placed.y);
}

/** The canvas font of a level's label at the size its settings ask for. */
export function labelFontOf(fontSize: number): string {
  return `${LABEL_FONT_WEIGHT} ${fontSize}px ${LABEL_FONT_FAMILY}`;
}
