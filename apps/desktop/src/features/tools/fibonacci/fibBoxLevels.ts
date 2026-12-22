import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import {
  settingStyleKey,
  type SettingStyleDefinition,
  type SettingStyleLevel,
} from '../../chart/engine/settings/settingStyles';
import type { ChartDrawingPaintTarget, ChartToolGeometry } from '../../chart/engine/tools/toolContract';
import { screenPointOf, slotOrZeroOf, slotToTimeMs } from '../geometry/anchorPoint';
import { drawFillPolygon } from '../geometry/canvasDraw';
import { nearSegment, type PanePoint, type PaneSegment, type PaneSize } from '../geometry/lineGeometry';
import { levelStyleDef } from '../geometry/lineSettingsSchemas';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import {
  fibFanBarLevel,
  fibFanBarSpan,
  fibFanPriceLabelAnchor,
  fibFanPriceLevel,
  fibFanPriceSpan,
  fibFanTimeLabelAnchor,
  type FibFanAnchorPoints,
  type FibFanBarSpan,
  type FibFanLabelAnchor,
  type FibFanOrder,
  type FibFanPriceLabelSide,
  type FibFanSpan,
  type FibFanTimeLabelSide,
} from './fibFanGeometry';
import { anchorPlacementsOf, completeAnchorsOf, FIB_ANCHOR_KIND } from './fibLevelToolFactory';
import {
  FIB_LABEL_DEFAULTS,
  fibLevelLabel,
  type FibLabelSettings,
  type FibLevel,
  type FibLevelSettings,
} from './fibLevels';
import { labelFontOf, paintFibLevelSegment } from './fibLevelSegments';

/**
 * What the two boxes — the speed resistance fan and the Gann box — share of their levels: the seven price
 * and seven time rows, the place the pane gives each level, the four switches that show the labels around
 * the box with the painting of those labels, the lines that run across the box and the stretch a
 * background shades between two neighbouring levels.
 */

/** How many anchors a box is placed from: A and B. */
export const FIB_BOX_POINT_COUNT = 2;

/** The step a level row moves its value by. */
const LEVEL_VALUE_STEP = 0.001;

/** The seven coefficients a box counts its levels at, in the order its rows list them. */
const BOX_LEVEL_VALUES = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1] as const;

/** The colour each of those coefficients paints its lines, its shaded stretch and its labels in. */
const BOX_LEVEL_COLORS = ['#808080', '#ff9800', '#00bcd4', '#4caf50', '#089981', '#2962ff', '#808080'] as const;

/** The rows one level set of a box lists: the seven coefficients, each with its own switch and colour. */
export function fibBoxLevelStylesOf(idPrefix: string, titlePrefix: string): readonly SettingStyleLevel[] {
  return BOX_LEVEL_VALUES.map((value, index) =>
    levelStyleDef(
      `${idPrefix}${index + 1}`,
      `${titlePrefix} ${value}`,
      { value, color: BOX_LEVEL_COLORS[index], visible: true },
      { step: LEVEL_VALUE_STEP },
    ),
  );
}

/** One switch that shows a box's labels on one side of it. */
function labelSwitchDef(id: string, title: string): SettingStyleDefinition {
  return { kind: 'toggle', id, title, defaults: { visible: true } };
}

/** The stored keys of the four switches that show the labels around the box. */
const LABEL_LEFT_ID = 'labelsLeft';
const LABEL_RIGHT_ID = 'labelsRight';
const LABEL_TOP_ID = 'labelsTop';
const LABEL_BOTTOM_ID = 'labelsBottom';

/** The four switches that show the labels left, right, above and below the box of A and B. */
export const FIB_BOX_LABEL_STYLES: readonly SettingStyleDefinition[] = [
  labelSwitchDef(LABEL_LEFT_ID, 'Left labels'),
  labelSwitchDef(LABEL_RIGHT_ID, 'Right labels'),
  labelSwitchDef(LABEL_TOP_ID, 'Top labels'),
  labelSwitchDef(LABEL_BOTTOM_ID, 'Bottom labels'),
];

/** Which sides of the box the labels are written on. */
export interface FibBoxLabelSwitches {
  readonly left: boolean;
  readonly right: boolean;
  readonly top: boolean;
  readonly bottom: boolean;
}

/** The four label switches, each falling back to on while nothing readable is stored. */
export function readFibBoxLabelSides(settings: SettingValues): FibBoxLabelSwitches {
  return {
    left: readLabelSwitch(settings, LABEL_LEFT_ID),
    right: readLabelSwitch(settings, LABEL_RIGHT_ID),
    top: readLabelSwitch(settings, LABEL_TOP_ID),
    bottom: readLabelSwitch(settings, LABEL_BOTTOM_ID),
  };
}

/** One label switch as the record stores it, on while nothing readable is stored. */
function readLabelSwitch(settings: SettingValues, id: string): boolean {
  const stored = settings[settingStyleKey(id, 'visible')];
  return typeof stored === 'boolean' ? stored : true;
}

/** One price level the pane could place, at its y: the coefficient and colour it paints and labels in. */
export interface PlacedPriceLevel {
  readonly coefficient: number;
  readonly color: string;
  readonly y: number;
}

/** One time level the pane could place, at its x: the coefficient and colour it paints and labels in. */
export interface PlacedTimeLevel {
  readonly coefficient: number;
  readonly color: string;
  readonly x: number;
}

/** The levels of one box the pane could place, as its lines, its shaded stretches and its labels read them. */
export interface FibBoxPlacedLevels {
  readonly priceLevels: readonly PlacedPriceLevel[];
  readonly timeLevels: readonly PlacedTimeLevel[];
}

/** The pane a box places its levels on: its geometry, its bars and its extent. */
export interface FibBoxPane {
  readonly geometry: ChartToolGeometry;
  readonly barSeries: TimeModel;
  readonly rect: PaneSize;
}

/** The pane of one drawing, read once from its host. */
export function fibBoxPaneOf(context: GeometricDrawingContext): FibBoxPane {
  const geometry = context.host.geometry;
  const chartRect = geometry.viewport().chartRect;
  return { geometry, barSeries: context.host.barSeries, rect: { width: chartRect.width, height: chartRect.height } };
}

/** The two anchors of one box on the pane, with the price and bar spans its level sets are counted over. */
export interface FibBoxAnchors {
  readonly points: FibFanAnchorPoints;
  readonly priceSpan: FibFanSpan;
  readonly barSpan: FibFanBarSpan;
}

/** One box's anchors in pane coordinates with the spans its price and bar levels count over. */
export function fibBoxAnchorsOf(
  context: GeometricDrawingContext,
  pane: FibBoxPane,
  order: FibFanOrder,
): FibBoxAnchors | null {
  const placed = completeAnchorsOf(anchorPlacementsOf(context, FIB_BOX_POINT_COUNT));
  if (placed === null) {
    return null;
  }
  const [anchorA, anchorB] = placed;
  const pointA = screenPointOf(pane.geometry, anchorA, FIB_ANCHOR_KIND);
  const pointB = screenPointOf(pane.geometry, anchorB, FIB_ANCHOR_KIND);
  if (pointA === null || pointB === null) {
    return null;
  }
  const barA = barSlotOf(pane.barSeries, anchorA.timeMs);
  const barB = barSlotOf(pane.barSeries, anchorB.timeMs);
  return {
    points: { pointA, pointB },
    priceSpan: fibFanPriceSpan(anchorA.price, anchorB.price, order),
    barSpan: fibFanBarSpan(barA, barB, order),
  };
}

/** The whole bar slot an anchor's time sits on. */
function barSlotOf(barSeries: TimeModel, timeMs: number): number {
  return Math.round(slotOrZeroOf(barSeries, timeMs));
}

/** Every shown price level the pane can place, at the price its coefficient names. */
export function placedPriceLevelsOf(
  levels: readonly FibLevel[],
  span: FibFanSpan,
  geometry: ChartToolGeometry,
): PlacedPriceLevel[] {
  return placedLevelsOf(levels, (level) => placedPriceLevelOf(level, span, geometry));
}

/** Every shown time level the pane can place, at the whole bar its coefficient names. */
export function placedTimeLevelsOf(
  levels: readonly FibLevel[],
  span: FibFanBarSpan,
  pane: FibBoxPane,
): PlacedTimeLevel[] {
  return placedLevelsOf(levels, (level) => placedTimeLevelOf(level, span, pane));
}

/** Every level the pane could place, keeping the order the levels are listed in. */
function placedLevelsOf<Level>(levels: readonly FibLevel[], place: (level: FibLevel) => Level | null): Level[] {
  return levels.map(place).filter((level): level is Level => level !== null);
}

/** One price level placed on the pane at the price its coefficient names, or null off the price scale. */
function placedPriceLevelOf(level: FibLevel, span: FibFanSpan, geometry: ChartToolGeometry): PlacedPriceLevel | null {
  const y = geometry.priceToY(fibFanPriceLevel(level.value, span));
  return Number.isFinite(y) ? { coefficient: level.value, color: level.color, y } : null;
}

/** One time level placed on the pane at the whole bar its coefficient names, or null off the time scale. */
function placedTimeLevelOf(level: FibLevel, span: FibFanBarSpan, pane: FibBoxPane): PlacedTimeLevel | null {
  const bar = fibFanBarLevel(level.value, span);
  const x = pane.geometry.timeToX(slotToTimeMs(pane.barSeries, bar));
  return Number.isFinite(x) ? { coefficient: level.value, color: level.color, x } : null;
}

/** One line inside the box of A and B: the stretch it covers and the colour it paints in. */
export interface FibBoxLine {
  readonly segment: PaneSegment;
  readonly color: string;
}

/** One shaded stretch between two neighbouring shown levels: the polygon it fills and the colour it fills in. */
export interface FibBoxBand {
  readonly polygon: readonly PanePoint[];
  readonly color: string;
}

/** Paints every line inside the box of A and B in its own colour and the one stroke they share. */
export function paintFibBoxLines(
  target: ChartDrawingPaintTarget,
  lines: readonly FibBoxLine[],
  stroke: FibLevelSettings['stroke'],
): void {
  for (const line of lines) {
    paintFibLevelSegment(target, line.segment, line.color, stroke);
  }
}

/** Whether a pane point lies within the hit tolerance of any line inside the box of A and B. */
export function nearFibBoxLines(x: number, y: number, lines: readonly FibBoxLine[]): boolean {
  return lines.some((line) => nearSegment(x, y, line.segment));
}

/** Fills each shaded stretch between two neighbouring shown levels in its own colour. */
export function paintFibBoxBands(target: ChartDrawingPaintTarget, bands: readonly FibBoxBand[]): void {
  for (const band of bands) {
    drawFillPolygon(target.context, band.polygon, band.color);
  }
}

/** What a box's labels write: the coefficient alone, at the shared Fibonacci label size. */
const BOX_LABEL_FORMAT: FibLabelSettings = { ...FIB_LABEL_DEFAULTS, showPrices: false };

/** The sides of the box a price level writes its labels on, and the ones a time level writes on. */
const PRICE_LABEL_SIDES: readonly FibFanPriceLabelSide[] = ['left', 'right'];
const TIME_LABEL_SIDES: readonly FibFanTimeLabelSide[] = ['top', 'bottom'];

/** Writes the coefficient of every placed level on each side of the box its label switch shows. */
export function paintFibBoxLabels(
  target: ChartDrawingPaintTarget,
  levels: FibBoxPlacedLevels,
  anchors: FibFanAnchorPoints,
  sides: FibBoxLabelSwitches,
): void {
  const ctx = target.context;
  ctx.save();
  ctx.font = labelFontOf(BOX_LABEL_FORMAT.fontSize);
  for (const level of levels.priceLevels) {
    paintPriceLabels(ctx, level, anchors, sides);
  }
  for (const level of levels.timeLevels) {
    paintTimeLabels(ctx, level, anchors, sides);
  }
  ctx.restore();
}

/** One price level's labels, left and right of the box of A and B in the level's colour. */
function paintPriceLabels(
  ctx: CanvasRenderingContext2D,
  level: PlacedPriceLevel,
  anchors: FibFanAnchorPoints,
  sides: FibBoxLabelSwitches,
): void {
  const text = boxLabelText(level.coefficient);
  for (const side of PRICE_LABEL_SIDES) {
    if (sides[side]) {
      paintLabelAt(ctx, text, level.color, fibFanPriceLabelAnchor(anchors, level.y, side));
    }
  }
}

/** One time level's labels, above and below the box of A and B in the level's colour. */
function paintTimeLabels(
  ctx: CanvasRenderingContext2D,
  level: PlacedTimeLevel,
  anchors: FibFanAnchorPoints,
  sides: FibBoxLabelSwitches,
): void {
  const text = boxLabelText(level.coefficient);
  for (const side of TIME_LABEL_SIDES) {
    if (sides[side]) {
      paintLabelAt(ctx, text, level.color, fibFanTimeLabelAnchor(anchors, level.x, side));
    }
  }
}

/** What one level's label writes: its coefficient alone, in the box's label format. */
function boxLabelText(coefficient: number): string {
  return fibLevelLabel(coefficient, '', BOX_LABEL_FORMAT);
}

/** Writes one label in its level's colour at the point its anchor names. */
function paintLabelAt(ctx: CanvasRenderingContext2D, text: string, color: string, anchor: FibFanLabelAnchor): void {
  if (text === '') {
    return;
  }
  ctx.fillStyle = color;
  ctx.textAlign = anchor.textAlign;
  ctx.textBaseline = anchor.textBaseline;
  ctx.fillText(text, anchor.x, anchor.y);
}
