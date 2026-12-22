import { pointAtX, type PanePoint, type PaneSegment } from '../geometry/lineGeometry';
import type { TextHorizontalAlign, TextVerticalAlign } from '../geometry/lineSettingsSchemas';

/**
 * Where a level's label and its own text sit along the level's segment, and the stretches those texts leave
 * free in its line. The label sits outside its end unless Extend reaches the pane edge; the level's own text
 * sits inside its end, on its middle, or beside the label when both share the same position and alignment.
 */

/** How far a label or a level text stands clear of its line's end, its line and the other text, in pane CSS px. */
export const LABEL_CLEARANCE_PX = 4;

/** How far a level text's press box reaches past its writing, in pane CSS px. */
const LEVEL_TEXT_BOX_PADDING_X = 4;
const LEVEL_TEXT_BOX_PADDING_Y = 2;

/** The stretch one written text leaves empty in a level's line, in pane CSS px. */
export interface LineGap {
  readonly from: number;
  readonly to: number;
}

/** One text placed against its line: where it starts, the row it sits on and the baseline it draws with. */
export interface PlacedLevelText {
  readonly x: number;
  readonly y: number;
  readonly textAlign: TextHorizontalAlign;
  readonly textBaseline: CanvasTextBaseline;
}

/** A level's label or own text as its placement reads it: what it says, how wide it measures and how it aligns. */
export interface MeasuredLevelText {
  readonly text: string;
  readonly width: number;
  readonly hAlign: TextHorizontalAlign;
  readonly vAlign: TextVerticalAlign;
}

/** Where a level's label and own text sit along its segment, and every stretch they leave free in its line. */
export interface LevelTextPlacement {
  readonly label: PlacedLevelText;
  readonly text: PlacedLevelText | null;
  readonly lineGaps: readonly LineGap[];
}

/** Everything one level's placement reads: its segment, its two texts and whether the line reaches a pane edge. */
export interface LevelTextPlacementInput {
  readonly segment: PaneSegment;
  readonly label: MeasuredLevelText;
  readonly text: MeasuredLevelText;
  readonly extendLeft: boolean;
  readonly extendRight: boolean;
}

/** A text's horizontal anchor along its line, before its vertical alignment places it. */
interface HorizontalAnchor {
  readonly x: number;
  readonly y: number;
  readonly textAlign: TextHorizontalAlign;
}

/** A text's left and right edges along its line, in pane CSS px. */
interface HorizontalBounds {
  readonly left: number;
  readonly right: number;
}

/** One segment's two ends in pane reading order: the smaller x first, the smaller y first when vertical. */
interface SegmentEnds {
  readonly left: PanePoint;
  readonly right: PanePoint;
}

/** Which pane edges a level's line reaches, so its outside labels stand inside the pane instead. */
interface LineReach {
  readonly extendLeft: boolean;
  readonly extendRight: boolean;
}

/** Where a text hangs off its line: its row and the baseline it rests on. */
interface VerticalText {
  readonly y: number;
  readonly textBaseline: CanvasTextBaseline;
}

/** Whether a level's label or own text writes anything. */
export function textIsWritten(text: string): boolean {
  return text.trim() !== '';
}

/** Where one level's label and own text sit along its segment, and the two stretches they cut from its line. */
export function levelTextPlacementOf({
  segment,
  label,
  text,
  extendLeft,
  extendRight,
}: LevelTextPlacementInput): LevelTextPlacement {
  const ends = endsOf(segment);
  const anchors = anchorsOf(ends, label, text, { extendLeft, extendRight });
  return {
    label: placedTextOf(anchors.label, label.vAlign),
    text: textIsWritten(text.text) ? placedTextOf(anchors.text, text.vAlign) : null,
    lineGaps: lineGapsOf(anchors, label, text),
  };
}

/** The stretches a level's line is drawn over: its whole segment, cut around every text that sits on it. */
export function lineRunsAroundGaps(segment: PaneSegment, gaps: readonly LineGap[]): PaneSegment[] {
  if (gaps.length === 0 || segment.x1 === segment.x2) {
    return [segment];
  }
  const ends = endsOf(segment);
  const runs: PaneSegment[] = [];
  let fromX = ends.left.x;
  for (const gap of mergedGapsOf(gaps, ends.left.x, ends.right.x)) {
    if (gap.from > fromX) {
      pushRun(runs, segmentBetweenX(segment, fromX, gap.from));
    }
    fromX = Math.max(fromX, gap.to);
  }
  if (fromX < ends.right.x) {
    pushRun(runs, segmentBetweenX(segment, fromX, ends.right.x));
  }
  return runs;
}

/** Both anchors, moved side by side while the label and the text share the same position and alignment. */
function anchorsOf(
  ends: SegmentEnds,
  label: MeasuredLevelText,
  text: MeasuredLevelText,
  reach: LineReach,
): { readonly label: HorizontalAnchor; readonly text: HorizontalAnchor } {
  const labelAnchor = labelAnchorOf(ends, label.hAlign, reach);
  const textAnchor = textAnchorOf(ends, text.hAlign);
  if (!sharesPlacement(label, text)) {
    return { label: labelAnchor, text: textAnchor };
  }
  return adjacentAnchorsOf(ends, label, text, labelAnchor, textAnchor);
}

/** Whether a written label and a written text take both the same position along the line and the same alignment. */
function sharesPlacement(label: MeasuredLevelText, text: MeasuredLevelText): boolean {
  return (
    textIsWritten(label.text) &&
    textIsWritten(text.text) &&
    label.hAlign === text.hAlign &&
    label.vAlign === text.vAlign
  );
}

/** A label's anchor: outside its line's end, or inside the end while Extend reaches the pane edge. */
function labelAnchorOf(ends: SegmentEnds, hAlign: TextHorizontalAlign, reach: LineReach): HorizontalAnchor {
  if (hAlign === 'center') {
    return centerAnchorOf(ends);
  }
  return hAlign === 'left' ? leftLabelAnchorOf(ends.left, reach) : rightLabelAnchorOf(ends.right, reach);
}

/** A level's own text anchor: inside the end its alignment picks, or on the line's middle. */
function textAnchorOf(ends: SegmentEnds, hAlign: TextHorizontalAlign): HorizontalAnchor {
  if (hAlign === 'center') {
    return centerAnchorOf(ends);
  }
  if (hAlign === 'left') {
    return { x: ends.left.x + LABEL_CLEARANCE_PX, y: ends.left.y, textAlign: 'left' };
  }
  return { x: ends.right.x - LABEL_CLEARANCE_PX, y: ends.right.y, textAlign: 'right' };
}

/** A text centred on the middle of its line. */
function centerAnchorOf(ends: SegmentEnds): HorizontalAnchor {
  const middle = middlePointOf(ends);
  return { x: middle.x, y: middle.y, textAlign: 'center' };
}

/** A left label: outside the line's left end, or inside the pane's edge while the line reaches it. */
function leftLabelAnchorOf(end: PanePoint, reach: LineReach): HorizontalAnchor {
  if (reach.extendLeft) {
    return { x: end.x + LABEL_CLEARANCE_PX, y: end.y, textAlign: 'left' };
  }
  return { x: end.x - LABEL_CLEARANCE_PX, y: end.y, textAlign: 'right' };
}

/** A right label: outside the line's right end, or inside the pane's edge while the line reaches it. */
function rightLabelAnchorOf(end: PanePoint, reach: LineReach): HorizontalAnchor {
  if (reach.extendRight) {
    return { x: end.x - LABEL_CLEARANCE_PX, y: end.y, textAlign: 'right' };
  }
  return { x: end.x + LABEL_CLEARANCE_PX, y: end.y, textAlign: 'left' };
}

/**
 * The label and the level's own text standing side by side with the label clearance between: the text
 * follows the label, and the pair stays centred on the line's middle while it is centred.
 */
function adjacentAnchorsOf(
  ends: SegmentEnds,
  label: MeasuredLevelText,
  text: MeasuredLevelText,
  labelAnchor: HorizontalAnchor,
  textAnchor: HorizontalAnchor,
): { readonly label: HorizontalAnchor; readonly text: HorizontalAnchor } {
  if (label.hAlign === 'center') {
    const pairWidth = label.width + LABEL_CLEARANCE_PX + text.width;
    const left = middlePointOf(ends).x - pairWidth / 2;
    return {
      label: { ...labelAnchor, x: left + label.width / 2 },
      text: { ...textAnchor, x: left + label.width + LABEL_CLEARANCE_PX + text.width / 2 },
    };
  }
  const labelBounds = boundsOf(labelAnchor, label.width);
  if (label.hAlign === 'left') {
    return { label: labelAnchor, text: { ...textAnchor, x: labelBounds.right + LABEL_CLEARANCE_PX } };
  }
  return { label: labelAnchor, text: { ...textAnchor, x: labelBounds.left - LABEL_CLEARANCE_PX } };
}

/** One text's row and baseline from its vertical alignment against the line it sits on. */
function placedTextOf(anchor: HorizontalAnchor, vAlign: TextVerticalAlign): PlacedLevelText {
  const vertical = verticalTextOf(anchor.y, vAlign);
  return { x: anchor.x, y: vertical.y, textAlign: anchor.textAlign, textBaseline: vertical.textBaseline };
}

/** Where a text hangs off its line: over its middle, above it or below it. */
function verticalTextOf(levelY: number, vAlign: TextVerticalAlign): VerticalText {
  if (vAlign === 'top') {
    return { y: levelY - LABEL_CLEARANCE_PX, textBaseline: 'bottom' };
  }
  if (vAlign === 'bottom') {
    return { y: levelY + LABEL_CLEARANCE_PX, textBaseline: 'top' };
  }
  return { y: levelY, textBaseline: 'middle' };
}

/** The stretches a label or a level's own text leaves free in the line, in the order they are measured. */
function lineGapsOf(
  anchors: { readonly label: HorizontalAnchor; readonly text: HorizontalAnchor },
  label: MeasuredLevelText,
  text: MeasuredLevelText,
): LineGap[] {
  const gaps: LineGap[] = [];
  if (textIsWritten(label.text) && label.hAlign === 'center' && label.vAlign === 'middle') {
    gaps.push(gapAround(anchors.label, label.width));
  }
  if (textIsWritten(text.text) && text.vAlign === 'middle') {
    gaps.push(gapAround(anchors.text, text.width));
  }
  return gaps;
}

/** The stretch one text opens in its line, clear of the text by the label clearance on both sides. */
function gapAround(anchor: HorizontalAnchor, width: number): LineGap {
  const bounds = boundsOf(anchor, width);
  return { from: bounds.left - LABEL_CLEARANCE_PX, to: bounds.right + LABEL_CLEARANCE_PX };
}

/** One text's left and right edges along its line, from its width and alignment. */
function boundsOf(anchor: HorizontalAnchor, width: number): HorizontalBounds {
  if (anchor.textAlign === 'left') {
    return { left: anchor.x, right: anchor.x + width };
  }
  if (anchor.textAlign === 'right') {
    return { left: anchor.x - width, right: anchor.x };
  }
  return { left: anchor.x - width / 2, right: anchor.x + width / 2 };
}

/** The stretches of one line cut by the gaps, clipped to the line and merged wherever they overlap. */
function mergedGapsOf(gaps: readonly LineGap[], leftX: number, rightX: number): LineGap[] {
  const clipped = gaps
    .map((gap) => ({ from: Math.max(gap.from, leftX), to: Math.min(gap.to, rightX) }))
    .filter((gap) => gap.to > gap.from)
    .sort((first, second) => first.from - second.from);
  const merged: LineGap[] = [];
  for (const gap of clipped) {
    const last = merged[merged.length - 1];
    if (last !== undefined && gap.from <= last.to) {
      merged[merged.length - 1] = { from: last.from, to: Math.max(last.to, gap.to) };
    } else {
      merged.push(gap);
    }
  }
  return merged;
}

/** Adds a run to the runs of a line, skipping a boundary the segment cannot give a point for. */
function pushRun(runs: PaneSegment[], run: PaneSegment | null): void {
  if (run !== null) {
    runs.push(run);
  }
}

/** The part of a segment between two x positions along it; a horizontal segment keeps those x exactly. */
function segmentBetweenX(segment: PaneSegment, fromX: number, toX: number): PaneSegment | null {
  if (segment.y1 === segment.y2) {
    return { x1: fromX, y1: segment.y1, x2: toX, y2: segment.y2 };
  }
  const from = pointAtX(segment, fromX);
  const to = pointAtX(segment, toX);
  if (from === null || to === null) {
    return null;
  }
  return { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
}

/** One segment's ends in pane reading order: the smaller x first, the smaller y first when vertical. */
function endsOf(segment: PaneSegment): SegmentEnds {
  const first: PanePoint = { x: segment.x1, y: segment.y1 };
  const second: PanePoint = { x: segment.x2, y: segment.y2 };
  if (first.x < second.x) {
    return { left: first, right: second };
  }
  if (first.x > second.x) {
    return { left: second, right: first };
  }
  return first.y <= second.y ? { left: first, right: second } : { left: second, right: first };
}

/** The middle point of a segment. */
function middlePointOf({ left, right }: SegmentEnds): PanePoint {
  return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
}

/** The box one placed level text covers, in pane CSS px, unturned as its line writes it. */
export interface LevelTextBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The box one placed text covers: its measured writing plus a press margin, from its alignment and baseline. */
export function levelTextBoxOf(placed: PlacedLevelText, textWidth: number, fontSize: number): LevelTextBox {
  const left = boundsOf(placed, textWidth).left;
  const top = verticalTopOf(placed, fontSize);
  return {
    x: left - LEVEL_TEXT_BOX_PADDING_X,
    y: top - LEVEL_TEXT_BOX_PADDING_Y,
    width: textWidth + LEVEL_TEXT_BOX_PADDING_X * 2,
    height: fontSize + LEVEL_TEXT_BOX_PADDING_Y * 2,
  };
}

/** Whether a pane point lies in a level text's press box. */
export function levelTextBoxHolds(box: LevelTextBox, x: number, y: number): boolean {
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
}

/** The top edge of a placed text's writing, from the baseline it draws against. */
function verticalTopOf(placed: PlacedLevelText, fontSize: number): number {
  if (placed.textBaseline === 'top') {
    return placed.y;
  }
  if (placed.textBaseline === 'bottom') {
    return placed.y - fontSize;
  }
  return placed.y - fontSize / 2;
}
