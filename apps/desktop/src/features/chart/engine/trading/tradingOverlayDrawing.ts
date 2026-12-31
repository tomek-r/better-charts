import { palette } from '../../../../shared/theme/palette';
import { drawSeparatedText, separatedTextWidth } from '../../../../shared/canvas/separatedText';
import type { RenderViewport } from '../surface/overlayRenderer';
import type { RiskSide } from '../../../../shared/bridge/types';
import type { TradingAlignment } from './tradingDisplayOptions';
import type { TradingLabelHit } from './labels/tradingLabelTypes';

export interface TradingHitRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TradingHitCircle {
  x: number;
  y: number;
  r: number;
}

/** Pane geometry in chart-host CSS pixels. */
export interface TradingChartRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Pane geometry, price inverse transform and label queue of one paint — the geometry the host pointer handlers
 * hit-test against. `bindViewportHit` fills the geometry once the viewport can be drawn.
 */
export interface TradingViewportHit {
  labels?: TradingLabelHit[];
  chartRect?: TradingChartRect;
  /** Viewport px → price inverse transform from the last paint (UNCLAMPED, like the library's yToPrice —
   *  a drag may extrapolate past the range). */
  toPrice?: (y: number) => number;
}

/** The trading overlay's colours: the entry side reads blue for a buy (the palette's own buy blue) and red
 *  for a sell, the exits keep amber for the stop loss and teal for the take profit (palette.up). */
export const TRADING_COLORS = {
  get buy(): string {
    return palette.buy;
  },
  get sell(): string {
    return palette.sell;
  },
  get sl(): string {
    return palette.warn;
  },
  get tp(): string {
    return palette.up;
  },
  get text(): string {
    return palette.textSecondary;
  },
  get surface(): string {
    return palette.panel;
  },
} as const;

/** Corner radius and row anchors shared by staged and live trading overlays. */
export const WIDGET_RADIUS = 4;
export const ROW_INSET = 24;
/** Cancel chip center and handle/tag column offsets from chartRect.x. */
export const CANCEL_CHIP_X = ROW_INSET + 10;
export const HANDLE_X = ROW_INSET + 26;
/** Handle column offset from a row's LEFT edge: past the ✕ (and ▾) chips. */
export const HANDLE_ROW_OFFSET = HANDLE_X - ROW_INSET;
/** Handle tag padding and the inset of the text drawn inside it. */
const HANDLE_SIDE_PADDING = 14;
const HANDLE_TEXT_INSET = 7;

/** The canvas fonts of the row text in staged and live trading overlays. */
export const ROW_FONT_REGULAR = '400 12px system-ui, sans-serif';
export const ROW_FONT_SEMIBOLD = '600 12px system-ui, sans-serif';

/** Which half of the two-pass z-order a row overlay paints. */
export type OverlayPass = 'lines' | 'labels';

export function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/** Pointed (pentagon/arrow) outline tag: grip + segments, tip on the right. */
export function tagPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, tip: number) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w - tip, y);
  ctx.lineTo(x + w, y + h / 2);
  ctx.lineTo(x + w - tip, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
}

/** The square chip frame shared by the ✕ and ▾ segments (circumscribing circle r = 10). */
function drawChipFrame(ctx: CanvasRenderingContext2D, cx: number, cy: number, color: string): TradingHitCircle {
  const r = 10;
  roundedRect(ctx, cx - r, cy - r, r * 2, r * 2, WIDGET_RADIUS);
  ctx.fillStyle = TRADING_COLORS.surface;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.lineCap = 'round';
  ctx.lineWidth = 1.75;
  return { x: cx, y: cy, r };
}

/** Draw a 20×20 cancel chip and return the circle that covers its painted area. */
export function drawCancelChip(ctx: CanvasRenderingContext2D, cx: number, cy: number, color: string): TradingHitCircle {
  const hit = drawChipFrame(ctx, cx, cy, color);
  const strokeHalfLength = 2.4;
  ctx.beginPath();
  ctx.moveTo(cx - strokeHalfLength, cy - strokeHalfLength);
  ctx.lineTo(cx + strokeHalfLength, cy + strokeHalfLength);
  ctx.moveTo(cx + strokeHalfLength, cy - strokeHalfLength);
  ctx.lineTo(cx - strokeHalfLength, cy + strokeHalfLength);
  ctx.stroke();
  ctx.lineCap = 'butt';
  return hit;
}

/** Distance from the ✕ chip centre to the ▾ chip centre: one chip width plus a 2px seam. */
export const PARTIAL_CHIP_OFFSET = 22;

/** The ▾ segment that opens the partial-close menu; styled exactly like the ✕. */
export function drawPartialChip(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  color: string,
): TradingHitCircle {
  const hit = drawChipFrame(ctx, cx, cy, color);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 3.2, cy - 1.4);
  ctx.lineTo(cx, cy + 2);
  ctx.lineTo(cx + 3.2, cy - 1.4);
  ctx.stroke();
  ctx.lineJoin = 'miter';
  ctx.lineCap = 'butt';
  return hit;
}

/** Distance from the ✕ chip centre to the ⇄ reverse chip centre: one chip width plus a 2px seam. */
export const REVERSE_CHIP_OFFSET = 22;

/** The ⇄ segment that reverses the position: the same frame with two opposing arrows. */
export function drawReverseChip(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  color: string,
): TradingHitCircle {
  const hit = drawChipFrame(ctx, cx, cy, color);
  const halfLength = 4.2;
  const rowGap = 2.4;
  const head = 2.2;
  ctx.beginPath();
  // The upper arrow runs right and the lower one left, the way the ⇄ glyph reads.
  ctx.moveTo(cx - halfLength, cy - rowGap);
  ctx.lineTo(cx + halfLength, cy - rowGap);
  ctx.moveTo(cx + halfLength - head, cy - rowGap - head);
  ctx.lineTo(cx + halfLength, cy - rowGap);
  ctx.lineTo(cx + halfLength - head, cy - rowGap + head);
  ctx.moveTo(cx + halfLength, cy + rowGap);
  ctx.lineTo(cx - halfLength, cy + rowGap);
  ctx.moveTo(cx - halfLength + head, cy + rowGap - head);
  ctx.lineTo(cx - halfLength, cy + rowGap);
  ctx.lineTo(cx - halfLength + head, cy + rowGap + head);
  ctx.stroke();
  ctx.lineCap = 'butt';
  return hit;
}

/**
 * What follows the handle label: the right-aligned live amount (its column reserved up front so the box
 * never jitters) and the parts that ride after it, separated by the diamond. `amount.color` paints the
 * amount alone; the box, its label and the trailing parts stay in the handle's own colour.
 */
export interface HandleTrailing {
  parts: string[];
  amount: { text: string; width: number; color?: string };
}

/** Text metrics of a handle tag: its painted width and where the trailing segments start. */
interface HandleLayout {
  width: number;
  trailingOffset: number;
  trailingParts: string[];
}

function measureHandleLayout(ctx: CanvasRenderingContext2D, label: string, trailing?: HandleTrailing): HandleLayout {
  ctx.font = ROW_FONT_REGULAR;
  const leadingWidth = ctx.measureText(`⋮⋮  ${label}`).width;
  const trailingOffset =
    leadingWidth + (trailing ? Math.max(trailing.amount.width, ctx.measureText(trailing.amount.text).width) : 0);
  // The empty first part makes the diamond sit between the amount and the first trailing part.
  const trailingParts = trailing ? ['', ...trailing.parts] : [];
  const contentWidth = trailing ? trailingOffset + separatedTextWidth(ctx, trailingParts) : leadingWidth;
  return { width: contentWidth + HANDLE_SIDE_PADDING, trailingOffset, trailingParts };
}

/** Painted width of a handle tag, so a row can be placed before it is drawn. */
export function measureHandleWidth(ctx: CanvasRenderingContext2D, label: string, trailing?: HandleTrailing): number {
  return measureHandleLayout(ctx, label, trailing).width;
}

/** Draggable outline handle tag; its tip points toward the controlled line. */
export function drawHandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  centerY: number,
  label: string,
  color: string,
  tipDown: boolean,
  trailing?: HandleTrailing,
): TradingHitRect {
  ctx.font = ROW_FONT_REGULAR;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const { width: w, trailingOffset, trailingParts } = measureHandleLayout(ctx, label, trailing);
  const h = 20;
  const top = centerY - h / 2;
  roundedRect(ctx, x, top, w, h, WIDGET_RADIUS);
  ctx.fillStyle = TRADING_COLORS.surface;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  if (tipDown) {
    ctx.moveTo(x + 8, top + h);
    ctx.lineTo(x + 16, top + h);
    ctx.lineTo(x + 12, top + h + 5);
  } else {
    ctx.moveTo(x + 8, top);
    ctx.lineTo(x + 16, top);
    ctx.lineTo(x + 12, top - 5);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillText(`⋮⋮  ${label}`, x + HANDLE_TEXT_INSET, centerY + 0.5);
  if (trailing) {
    ctx.textAlign = 'right';
    ctx.fillStyle = trailing.amount.color ?? color;
    ctx.fillText(trailing.amount.text, x + HANDLE_TEXT_INSET + trailingOffset, centerY + 0.5);
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    drawSeparatedText(ctx, trailingParts, x + HANDLE_TEXT_INSET + trailingOffset, centerY + 0.5);
  }
  return { x, y: top, w, h };
}

/** Row geometry: every row is 20px tall and centred on its line. */
export const ROW_HEIGHT = 20;
export const ROW_HALF_HEIGHT = ROW_HEIGHT / 2;
/** A floating SL/TP handle sits this far from the entry row, away from the price it protects. */
const FLOATING_EXIT_OFFSET = 32;

export const titleCase = (label: string) => label.toLowerCase().replace(/(^|\s)\S/g, (char) => char.toUpperCase());

/** Left edge of a row inside the pane, for the alignment the display options ask for. */
export function rowLeftFor(chartX: number, chartWidth: number, rowWidth: number, alignment: TradingAlignment): number {
  const left = chartX + ROW_INSET;
  if (alignment === 'center') {
    return Math.max(left, Math.round(chartX + (chartWidth - rowWidth) / 2));
  }
  if (alignment === 'right') {
    return Math.max(left, Math.round(chartX + chartWidth - ROW_INSET - rowWidth));
  }
  return left;
}

/** Hit rectangle of a row that starts at `rowLeft` (the ✕ chip's left side) and ends at `right`. */
export function rowRectTo(rowLeft: number, labelY: number, right: number): TradingHitRect {
  return { x: rowLeft, y: labelY - ROW_HALF_HEIGHT, w: right - rowLeft, h: ROW_HEIGHT };
}

/** Hit rectangle of an SL/TP row: the ✕ chip through the end of its handle box. */
export const exitRowRect = (rowLeft: number, labelY: number, box: TradingHitRect): TradingHitRect =>
  rowRectTo(rowLeft, labelY, box.x + box.w);

/** Dashed stub from the end of a row to the price axis, standing in for a hidden extended price line. */
export function drawShortPriceLine(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  toX: number,
  lineY: number,
  color: string,
): void {
  if (toX <= fromX) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(fromX, Math.round(lineY) + 0.5);
  ctx.lineTo(toX, Math.round(lineY) + 0.5);
  ctx.stroke();
  ctx.restore();
}

const CONNECTOR_AXIS_INSET = 12;
const CONNECTOR_ENTRY_RADIUS = 4;
const CONNECTOR_EXIT_RADIUS = 3.5;
const CONNECTOR_NODE_STROKE_WIDTH = 1.5;

export interface BracketConnectorInput {
  readonly chartX: number;
  readonly chartWidth: number;
  /** How the group's rows align: the connector sits beside them the same way. */
  readonly alignment: TradingAlignment;
  readonly entryY: number;
  readonly entryColor: string;
  readonly slY?: number;
  readonly tpY?: number;
  /** Right edge of the widest painted row of the group; undefined while none was painted. */
  readonly rowRight?: number;
}

/**
 * Where the connector line wants to sit: on its alignment's anchor, with centered rows
 * carrying it to the right of the widest one so it never crosses them.
 */
function connectorAxisX(input: BracketConnectorInput): number {
  const { chartX, chartWidth, alignment, rowRight } = input;
  if (alignment === 'left') {
    return chartX + CONNECTOR_AXIS_INSET;
  }
  if (alignment === 'right') {
    return chartX + chartWidth - CONNECTOR_AXIS_INSET;
  }
  return rowRight !== undefined ? rowRight + CONNECTOR_AXIS_INSET : chartX + chartWidth / 2;
}

function drawConnectorNode(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string): void {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = TRADING_COLORS.surface;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = CONNECTOR_NODE_STROKE_WIDTH;
  ctx.stroke();
}

/** Vertical connector line with hollow circle nodes linking an entry price line to its set SL/TP levels. */
export function drawBracketConnector(ctx: CanvasRenderingContext2D, input: BracketConnectorInput): void {
  const { chartX, chartWidth, entryY, entryColor, slY, tpY } = input;
  if (slY === undefined && tpY === undefined) {
    return;
  }
  const clampedX = Math.min(
    Math.max(connectorAxisX(input), chartX + CONNECTOR_AXIS_INSET),
    chartX + chartWidth - CONNECTOR_AXIS_INSET,
  );
  const x = Math.round(clampedX) + 0.5;
  const ys = [entryY, ...(slY !== undefined ? [slY] : []), ...(tpY !== undefined ? [tpY] : [])];
  const topY = Math.min(...ys);
  const bottomY = Math.max(...ys);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, topY);
  ctx.lineTo(x, bottomY);
  ctx.strokeStyle = entryColor;
  ctx.lineWidth = 1;
  ctx.stroke();

  drawConnectorNode(ctx, x, entryY, CONNECTOR_ENTRY_RADIUS, entryColor);
  if (slY !== undefined) {
    drawConnectorNode(ctx, x, slY, CONNECTOR_EXIT_RADIUS, TRADING_COLORS.sl);
  }
  if (tpY !== undefined) {
    drawConnectorNode(ctx, x, tpY, CONNECTOR_EXIT_RADIUS, TRADING_COLORS.tp);
  }
  ctx.restore();
}

/** Quantity tag padding around its text, and the gap its tip leaves before the next element. */
const QTY_TAG_PADDING = 16;
const QTY_TAG_TIP_GAP = 6;

/** Painted width of the pointed quantity tag, so a row can be placed before it is drawn. */
export function measureQtyTagWidth(ctx: CanvasRenderingContext2D, text: string): number {
  ctx.font = ROW_FONT_SEMIBOLD;
  return ctx.measureText(text).width + QTY_TAG_PADDING;
}

/** Painted width of the pointed quantity tag plus the gap after its tip: the span from its start x. */
export function measureQtyTagSpan(ctx: CanvasRenderingContext2D, text: string): number {
  return measureQtyTagWidth(ctx, text) + QTY_TAG_TIP_GAP;
}

/** Outlined text tag ("⋮⋮  |  1  |  Limit") returning where the next element starts. */
export function qtyTag(ctx: CanvasRenderingContext2D, cx: number, lineY: number, text: string, color: string): number {
  const tagW = measureQtyTagWidth(ctx, text);
  tagPath(ctx, cx, lineY - ROW_HALF_HEIGHT, tagW + 8, ROW_HEIGHT, 7);
  ctx.fillStyle = TRADING_COLORS.surface;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = TRADING_COLORS.text;
  ctx.fillText(text, cx + 8, lineY + 0.5);
  return cx + measureQtyTagSpan(ctx, text);
}

/** The text of an SL/TP handle, e.g. "SL -$50" / plain "TP". */
export const exitHandleLabel = (kind: 'sl' | 'tp', money: string | undefined): string =>
  `${kind === 'sl' ? 'SL' : 'TP'}${money ? ` ${money}` : ''}`;

/** SL/TP handle ("⋮⋮  SL -$50", plain "⋮⋮  SL" without money); its tip points toward the entry line. */
export function exitHandle(
  ctx: CanvasRenderingContext2D,
  handleX: number,
  lineY: number,
  kind: 'sl' | 'tp',
  money: string | undefined,
  entryY: number,
): TradingHitRect {
  return drawHandle(
    ctx,
    handleX,
    lineY,
    exitHandleLabel(kind, money),
    kind === 'sl' ? TRADING_COLORS.sl : TRADING_COLORS.tp,
    lineY < entryY,
  );
}

/** Where a level-less SL/TP handle floats: SL below a buy and TP above it, mirrored for a sell. */
export function floatingExitY(entryY: number, kind: 'sl' | 'tp', side: RiskSide): number {
  const aboveEntry = kind === 'sl' ? side === 'sell' : side === 'buy';
  return entryY + (aboveEntry ? -1 : 1) * FLOATING_EXIT_OFFSET;
}

/**
 * Starts a paint pass clipped to the pane, with the text state every trading row assumes: the chart leaves
 * `textAlign` wherever its own label pass ended, and a handle drawn before any chip used to inherit 'center'
 * — which shoved the ⋮⋮ grip half out of its box.
 */
export function beginPanePaint(ctx: CanvasRenderingContext2D, chartRect: TradingChartRect): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(chartRect.x, chartRect.y, chartRect.width, chartRect.height);
  ctx.clip();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
}

/**
 * Records the pane geometry the host pointer handlers hit-test against.
 * Returns false (recording nothing) when the viewport cannot be drawn.
 */
export function bindViewportHit(hit: TradingViewportHit, viewport: RenderViewport): boolean {
  const { x, y, width, height } = viewport.chartRect;
  const { min, max } = viewport.priceRange;
  if (width <= 0 || height <= 0 || !(max > min)) {
    return false;
  }
  hit.chartRect = { x, y, width, height };
  hit.toPrice = viewport.yToPrice;
  return true;
}

/** Translucent risk zone between the entry row and an exit level; skipped when far off-pane. */
export function fillRiskZone(
  ctx: CanvasRenderingContext2D,
  chartRect: TradingChartRect,
  entryY: number,
  levelY: number,
  color: string,
) {
  const { x, y, width, height } = chartRect;
  if (levelY < y - height || levelY > y + height * 2) {
    return;
  }
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = color;
  ctx.fillRect(x, Math.min(entryY, levelY), width, Math.abs(levelY - entryY));
  ctx.globalAlpha = 1;
}
