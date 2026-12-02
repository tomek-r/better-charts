import { palette } from '../../../shared/theme/palette';
import type { ChartToolHost } from '../../chart/engine/tools/toolContract';
import type { PanePoint } from '../geometry/lineGeometry';

/**
 * The panel every line's card paints in: TradingView's info-line box, the glyphs its rows lead with, the
 * width its text asks for, the seat it takes beside the line and the clamping that keeps it inside the plot
 * area. The info line's card and the stats card of a trend line draw through it, so the two read as one
 * family and the tools differ only in the rows they feed it and the seats they ask for.
 */

/** The glyph a card row leads with. */
export type LineCardIcon = 'verticalRange' | 'barSpan' | 'distance' | 'angle';

/** One row of a card: the glyph it leads with and the text it carries. */
export interface LineCardRow {
  readonly icon: LineCardIcon;
  readonly text: string;
}

/** Where a card stands on the pane, and how big its box is, in pane CSS px. */
interface LineCardBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One place a card may stand: the point it names, and where its box sits around that point. */
export interface LineCardSeat {
  /** The point the card stands beside, in pane CSS px. */
  readonly anchor: PanePoint;
  /** The side of the anchor the card's box takes: past it, short of it, or straddling it. */
  readonly side: 'left' | 'right' | 'center';
  /** How the card is levelled with the anchor: centred on it, or standing clear above it. */
  readonly level: 'centred' | 'above';
}

/** The seats a card may take, in the order it prefers them: it takes the first one the pane has room for. */
export type LineCardSeats = readonly [LineCardSeat, ...LineCardSeat[]];

/** How much room a card has on the pane: the plot area's width and height, in pane CSS px. */
export interface PaneExtent {
  readonly width: number;
  readonly height: number;
}

/** The card's own colours, which are TradingView's info-line panel: a near-black blue over the bars. */
const CARD_BACKGROUND = 'rgba(30, 34, 45, 0.92)';
const CARD_BORDER = 'rgba(255, 255, 255, 0.12)';
const CARD_TEXT_COLOR = palette.text;
const CARD_ICON_COLOR = palette.mutedStrong;

/** The card's box: its corner radius, its border, its padding and the height and glyph size of one row. */
const CARD_RADIUS = 6;
const CARD_BORDER_WIDTH = 1;
const CARD_PADDING = 8;
const CARD_ROW_HEIGHT = 16;
const CARD_ICON_SIZE = 12;
const CARD_ICON_STROKE = 1;
const CARD_ICON_GAP = 6;
const CARD_FONT = '11px system-ui, sans-serif';

/** How far a card stands from the point it names, and from the pane's edges. */
const LINE_CARD_GAP = 12;
const LINE_CARD_EDGE = 4;

/** The plot area of the host a card is painted on, as the room the card has. */
export function paneExtentOf(host: ChartToolHost): PaneExtent {
  return host.geometry.viewport().chartRect;
}

/** The rows a card keeps: the measures that carry text, in the order they were offered. */
export function cardRowsOf(rows: readonly LineCardRow[]): LineCardRow[] {
  return rows.filter(({ text }) => text !== '');
}

/** Paints a card of these rows in the first seat the pane has room for, held inside its plot area. */
export function paintLineCardAtSeat(
  paint: CanvasRenderingContext2D,
  pane: PaneExtent,
  rows: readonly LineCardRow[],
  seats: LineCardSeats,
): void {
  const box = seatedCardBoxOf(paint, pane, rows, seats);
  paintCardBody(paint, box);
  paintCardRows(paint, box, rows);
}

/** The card's box: measured, stood in its seat, then held inside the pane's plot area. */
function seatedCardBoxOf(
  paint: CanvasRenderingContext2D,
  pane: PaneExtent,
  rows: readonly LineCardRow[],
  seats: LineCardSeats,
): LineCardBox {
  const width = lineCardWidth(paint, rows);
  const height = lineCardHeight(rows);
  const seat = seatOf(seats, width, pane);
  const top = seat.level === 'above' ? seat.anchor.y - LINE_CARD_GAP - height : seat.anchor.y - height / 2;
  return {
    x: heldBetween(leftOfSeat(seat, width), LINE_CARD_EDGE, pane.width - width - LINE_CARD_EDGE),
    y: heldBetween(top, LINE_CARD_EDGE, pane.height - height - LINE_CARD_EDGE),
    width,
    height,
  };
}

/** The seat the card takes: the first one the pane has room for, and the last one when it has room for none. */
function seatOf(seats: LineCardSeats, width: number, pane: PaneExtent): LineCardSeat {
  return seats.find((seat) => paneLeavesRoom(seat, width, pane)) ?? seats[seats.length - 1];
}

/** Whether the pane leaves room for a card of this width in this seat: its own left edge stays inside it. */
function paneLeavesRoom(seat: LineCardSeat, width: number, pane: PaneExtent): boolean {
  return leftOfSeat(seat, width) + width <= pane.width - LINE_CARD_EDGE;
}

/** A card's left edge in a seat: past the point on its right, short of it on its left, centred on it. */
function leftOfSeat({ anchor, side }: LineCardSeat, width: number): number {
  if (side === 'right') {
    return anchor.x + LINE_CARD_GAP;
  }
  if (side === 'left') {
    return anchor.x - LINE_CARD_GAP - width;
  }
  return anchor.x - width / 2;
}

/** How wide a card of these rows is: its widest text, its glyph, the gap after it and the padding on both sides. */
function lineCardWidth(paint: CanvasRenderingContext2D, rows: readonly LineCardRow[]): number {
  paint.save();
  paint.font = CARD_FONT;
  const widest = Math.max(...rows.map((row) => paint.measureText(row.text).width));
  paint.restore();
  return Math.ceil(widest) + CARD_ICON_SIZE + CARD_ICON_GAP + CARD_PADDING * 2;
}

/** How tall a card of these rows is. */
function lineCardHeight(rows: readonly LineCardRow[]): number {
  return rows.length * CARD_ROW_HEIGHT + CARD_PADDING * 2;
}

/** A value held inside the bounds, and at the near one when they leave no room at all. */
function heldBetween(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, Math.max(min, max)));
}

/** A card's dark box and its one-pixel border. */
function paintCardBody(paint: CanvasRenderingContext2D, box: LineCardBox): void {
  paint.save();
  paint.beginPath();
  paint.roundRect(box.x, box.y, box.width, box.height, CARD_RADIUS);
  paint.fillStyle = CARD_BACKGROUND;
  paint.fill();
  paint.strokeStyle = CARD_BORDER;
  paint.lineWidth = CARD_BORDER_WIDTH;
  paint.stroke();
  paint.restore();
}

/** A card's rows: each one's glyph at the left of the padding, then its text. */
function paintCardRows(paint: CanvasRenderingContext2D, box: LineCardBox, rows: readonly LineCardRow[]): void {
  paint.save();
  paint.font = CARD_FONT;
  paint.textBaseline = 'middle';
  paint.fillStyle = CARD_TEXT_COLOR;
  rows.forEach((row, index) => {
    const top = box.y + CARD_PADDING + index * CARD_ROW_HEIGHT;
    paintCardIcon(paint, row.icon, { x: box.x + CARD_PADDING, y: top + (CARD_ROW_HEIGHT - CARD_ICON_SIZE) / 2 });
    paint.fillText(row.text, box.x + CARD_PADDING + CARD_ICON_SIZE + CARD_ICON_GAP, top + CARD_ROW_HEIGHT / 2);
  });
  paint.restore();
}

/** One row's glyph, drawn in its own colour at the top-left of its box. */
function paintCardIcon(paint: CanvasRenderingContext2D, icon: LineCardIcon, at: PanePoint): void {
  paint.save();
  paint.translate(at.x, at.y);
  paint.strokeStyle = CARD_ICON_COLOR;
  paint.lineWidth = CARD_ICON_STROKE;
  paint.lineCap = 'round';
  paint.lineJoin = 'round';
  paint.beginPath();
  CARD_ICONS[icon](paint);
  paint.stroke();
  paint.restore();
}

/** The glyphs the rows lead with: a vertical range, a candle's span, a distance and an angle, in a 12×12 box. */
const CARD_ICONS: Readonly<Record<LineCardIcon, (paint: CanvasRenderingContext2D) => void>> = {
  verticalRange: (paint) => {
    paint.moveTo(6, 1.5);
    paint.lineTo(6, 10.5);
    paint.moveTo(3, 4.5);
    paint.lineTo(6, 1.5);
    paint.lineTo(9, 4.5);
    paint.moveTo(3, 7.5);
    paint.lineTo(6, 10.5);
    paint.lineTo(9, 7.5);
  },
  barSpan: (paint) => {
    paint.moveTo(6, 1.5);
    paint.lineTo(6, 10.5);
    paint.rect(3.5, 3.5, 5, 6);
  },
  distance: (paint) => {
    paint.moveTo(1.5, 6);
    paint.lineTo(10.5, 6);
    paint.moveTo(1.5, 6);
    paint.lineTo(4, 3.5);
    paint.moveTo(1.5, 6);
    paint.lineTo(4, 8.5);
    paint.moveTo(10.5, 6);
    paint.lineTo(8, 3.5);
    paint.moveTo(10.5, 6);
    paint.lineTo(8, 8.5);
  },
  angle: (paint) => {
    paint.moveTo(1.5, 10.5);
    paint.lineTo(10.5, 10.5);
    paint.moveTo(1.5, 10.5);
    paint.lineTo(9.5, 2.5);
    paint.moveTo(6.5, 10.5);
    paint.arc(1.5, 10.5, 5, 0, -Math.PI / 4, true);
  },
};
