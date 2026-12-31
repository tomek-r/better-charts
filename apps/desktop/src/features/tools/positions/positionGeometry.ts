import { MS_PER_SECOND } from '../../../shared/time/units';
import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { TimeModel } from '../../chart/engine/bars/timeModel';
import type { ChartToolHost } from '../../chart/engine/tools/toolContract';
import { fractionalSlotOf, slotToTimeMs, timePriceOf, type GeometricAnchor } from '../geometry/anchorPoint';
import { instrumentTickSizeOf } from '../geometry/instrumentTickSize';
import { HIT_TOLERANCE_PX, type PanePoint, type PaneSegment } from '../geometry/lineGeometry';
import { handleOf, type GeometricDrawingContext, type GeometricHandle } from '../geometry/pointDrawingTool';
import {
  holdEntry,
  holdStop,
  holdTarget,
  isPositiveNumber,
  newPositionPrices,
  newPositionRightEdge,
  targetLevelSide,
  type PositionPrices,
  type PositionSide,
} from './positionLevels';
import { positionOutcome, type BarAt, type PositionOutcome } from './positionOutcome';

/**
 * A position drawing's geometry: the four anchors one press commits, the pane boxes its levels and its
 * outcome fill, and the drag of each of its four handles. The anchors are the only state: every box is read
 * back from them through the chart's own scales.
 */

/** The anchor of each part of a position: its entry, its right edge, its stop and its target. */
export const ENTRY_ANCHOR = 0;
export const RIGHT_EDGE_ANCHOR = 1;
export const STOP_ANCHOR = 2;
export const TARGET_ANCHOR = 3;

/** The ids a selected position's four handles are grabbed and hovered by. */
export const ENTRY_HANDLE_ID = 'entry';
export const RIGHT_EDGE_HANDLE_ID = 'rightEdge';
export const STOP_HANDLE_ID = 'stop';
export const TARGET_HANDLE_ID = 'target';

/** The decimals a chart that names no price precision of its own shows its prices with. */
const FALLBACK_PRICE_PRECISION = 2;

/** Fewest bars a dragged entry keeps between itself and the right edge. */
const ENTRY_BARS_LEFT_OF_RIGHT_EDGE = 1;

/** Fewest bars a dragged right edge keeps right of the entry. */
const RIGHT_EDGE_BARS_RIGHT_OF_ENTRY = 1;

/** A position read from its anchors: the entry's and the right edge's times, and its three prices. */
export interface PositionAnchors {
  readonly entryTimeMs: number;
  readonly rightEdgeTimeMs: number;
  readonly prices: PositionPrices;
}

/** An axis-aligned pane box, in pane CSS px. */
export interface PaneBox {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** Which of a position's two levels an outcome finished on, and so which colour its box fills. */
export type PositionLevelName = 'stop' | 'target';

/** Where a position played out once its entry filled: the box it fills and the arrow from the fill to it. */
export interface PositionOutcomePane {
  readonly box: PaneBox;
  readonly arrow: PaneSegment;
  readonly level: PositionLevelName;
}

/** One position on the pane: its entry line and the two boxes its stop and its target fill. */
export interface PositionPane {
  readonly entryX: number;
  readonly entryY: number;
  readonly rightEdgeX: number;
  readonly stopY: number;
  readonly targetY: number;
  readonly stopBox: PaneBox;
  readonly targetBox: PaneBox;
}

/** What a press gives a new position: the anchors it commits, or the reason the chart cannot hold it. */
export type PositionPlacement = { readonly anchors: GeometricAnchor[] } | { readonly refusal: string };

/** Where an outcome ends: the time of the bar it ends on and the price it ends at. */
interface OutcomeEnd {
  readonly timeSeconds: number;
  readonly price: number;
}

/** The bar slots a dragged time may not cross; a handle names only the bound it holds. */
interface SlotBounds {
  readonly earliest?: number;
  readonly latest?: number;
}

/** What a handle drag reads besides the anchors and the pointer: the position's side and its tick size. */
interface PositionDrag {
  readonly side: PositionSide;
  readonly tickSize: number;
}

/** One of a position's two levels as its handle drags it: the anchor it sits in and the rule holding it. */
interface LevelDrag {
  readonly anchor: number;
  readonly hold: (side: PositionSide, entry: number, level: number, tickSize: number) => number | undefined;
}

/** The stop and the target as their handles drag them, each held one tick on its own side of the entry. */
const STOP_LEVEL: LevelDrag = { anchor: STOP_ANCHOR, hold: holdStop };
const TARGET_LEVEL: LevelDrag = { anchor: TARGET_ANCHOR, hold: holdTarget };

/** The four anchors a press commits for a new position, or the reason the chart cannot place it. */
export function newPositionPlacement(
  host: ChartToolHost,
  side: PositionSide,
  pressAnchor: GeometricAnchor | undefined,
): PositionPlacement {
  const press = timePriceOf(pressAnchor);
  if (press === undefined) {
    return { refusal: 'A position needs a bar time and a price under the pointer.' };
  }
  if (!isPositiveNumber(press.price)) {
    return { refusal: 'A position cannot open at or below zero.' };
  }
  const visiblePriceRange = visiblePriceRangeOf(host);
  if (visiblePriceRange === undefined) {
    return { refusal: 'The chart shows no price range to place a position in.' };
  }
  const prices = newPositionPrices(side, press.price, visiblePriceRange, tickSizeOf(host));
  if (prices === undefined) {
    return { refusal: 'The position would put its stop or its target at or below zero.' };
  }
  const rightEdgeTimeMs = rightEdgeTimeOf(host, press.timeMs);
  if (rightEdgeTimeMs === undefined) {
    return { refusal: 'The chart has no bars to place the position on.' };
  }
  return { anchors: positionAnchorList(press.timeMs, rightEdgeTimeMs, prices) };
}

/** The position on the pane, or undefined while its anchors name no prices the pane can place. */
export function positionPaneOf(
  host: ChartToolHost,
  side: PositionSide,
  anchors: readonly GeometricAnchor[],
): PositionPane | undefined {
  const position = positionAnchorsOf(anchors, side);
  if (position === undefined) {
    return undefined;
  }
  const { geometry } = host;
  const entryX = geometry.timeToX(position.entryTimeMs);
  const entryY = geometry.priceToY(position.prices.entry);
  const rightEdgeX = geometry.timeToX(position.rightEdgeTimeMs);
  const stopY = geometry.priceToY(position.prices.stop);
  const targetY = geometry.priceToY(position.prices.target);
  if (!allFinite([entryX, entryY, rightEdgeX, stopY, targetY])) {
    return undefined;
  }
  return {
    entryX,
    entryY,
    rightEdgeX,
    stopY,
    targetY,
    stopBox: boxBetween(entryX, rightEdgeX, entryY, stopY),
    targetBox: boxBetween(entryX, rightEdgeX, entryY, targetY),
  };
}

/** How a position played out on the pane, or undefined while no bar filled its entry. */
export function positionOutcomePaneOf(
  host: ChartToolHost,
  side: PositionSide,
  anchors: readonly GeometricAnchor[],
): PositionOutcomePane | undefined {
  const position = positionAnchorsOf(anchors, side);
  if (position === undefined) {
    return undefined;
  }
  const outcome = positionOutcomeOf(host, position);
  if (outcome === undefined) {
    return undefined;
  }
  const barSeries = host.barSeries;
  const fillBar: RenderBar | undefined = barSeries.bars[outcome.entryBarIndex];
  const end = outcomeEndOf(barSeries, outcome, barSlotOf(barSeries, position.rightEdgeTimeMs));
  if (fillBar === undefined || end === undefined) {
    return undefined;
  }
  const { geometry } = host;
  const fillX = geometry.timeToX(fillBar.time * MS_PER_SECOND);
  const fillY = geometry.priceToY(position.prices.entry);
  const endX = geometry.timeToX(end.timeSeconds * MS_PER_SECOND);
  const endY = geometry.priceToY(end.price);
  if (!allFinite([fillX, fillY, endX, endY])) {
    return undefined;
  }
  return {
    box: boxBetween(fillX, endX, fillY, endY),
    arrow: { x1: fillX, y1: fillY, x2: endX, y2: endY },
    level: outcomeLevelOf(position.prices, end.price),
  };
}

/** How a position played out on its bars, or undefined while no bar filled its entry. */
export function positionOutcomeOf(host: ChartToolHost, position: PositionAnchors): PositionOutcome | undefined {
  const barSeries = host.barSeries;
  return positionOutcome(
    position.prices,
    barSlotOf(barSeries, position.entryTimeMs),
    barSlotOf(barSeries, position.rightEdgeTimeMs),
    barAtOf(barSeries),
  );
}

/** The bar slot a time sits on, rounded to the bar that time falls in. */
function barSlotOf(barSeries: TimeModel, timeMs: number): number {
  return Math.round(fractionalSlotOf(barSeries, timeMs));
}

/** Whether a pane point lies inside a pane box, its edges included. */
export function insidePaneBox(box: PaneBox, x: number, y: number): boolean {
  return box.left <= x && x <= box.right && box.top <= y && y <= box.bottom;
}

/** The four corners of a pane box, in the order that closes without crossing. */
export function boxCorners(box: PaneBox): PanePoint[] {
  return [
    { x: box.left, y: box.top },
    { x: box.right, y: box.top },
    { x: box.right, y: box.bottom },
    { x: box.left, y: box.bottom },
  ];
}

/** The four handles of a selected position: its entry, its right edge, its stop and its target. */
export function positionHandles(context: GeometricDrawingContext, side: PositionSide): GeometricHandle[] {
  const pane = positionPaneOf(context.host, side, context.anchors);
  if (pane === undefined) {
    return [];
  }
  const drag: PositionDrag = { side, tickSize: tickSizeOf(context.host) };
  return [
    entryHandleOf(pane, drag),
    rightEdgeHandleOf(pane, drag),
    stopHandleOf(pane, drag),
    targetHandleOf(pane, drag),
  ];
}

/**
 * The level grip a press at (x, y) grabs along a position's upper or lower edge: the stop's or the target's own
 * drag, held anywhere between the entry and the right edge. A press nearer the entry line than the edge grabs none,
 * so a position with a level close to its entry can still be moved by its middle.
 */
export function positionEdgeGripAt(
  x: number,
  y: number,
  context: GeometricDrawingContext,
  side: PositionSide,
): GeometricHandle | null {
  const pane = positionPaneOf(context.host, side, context.anchors);
  if (pane === undefined) {
    return null;
  }
  if (x < pane.stopBox.left || x > pane.stopBox.right) {
    return null;
  }

  const stopDistance = Math.abs(y - pane.stopY);
  const targetDistance = Math.abs(y - pane.targetY);
  const edgeDistance = Math.min(stopDistance, targetDistance);
  if (edgeDistance > HIT_TOLERANCE_PX || edgeDistance >= Math.abs(y - pane.entryY)) {
    return null;
  }

  const drag: PositionDrag = { side, tickSize: tickSizeOf(context.host) };
  return stopDistance < targetDistance ? stopHandleOf(pane, drag) : targetHandleOf(pane, drag);
}

/** The handle that drags a position's entry along the time scale and the price scale at once. */
function entryHandleOf(pane: PositionPane, drag: PositionDrag): GeometricHandle {
  const at = { x: pane.entryX, y: pane.entryY };
  const onDrag = (anchors: readonly GeometricAnchor[], pointer: GeometricAnchor, bars: TimeModel) =>
    entryAnchorsDragged(anchors, pointer, bars, drag);
  return handleOf(ENTRY_HANDLE_ID, at, 'circle', onDrag);
}

/** The handle that drags a position's right edge along the time scale, its prices staying where they are. */
function rightEdgeHandleOf(pane: PositionPane, drag: PositionDrag): GeometricHandle {
  const at = { x: pane.rightEdgeX, y: pane.entryY };
  const onDrag = (anchors: readonly GeometricAnchor[], pointer: GeometricAnchor, bars: TimeModel) =>
    rightEdgeAnchorsDragged(anchors, pointer, bars, drag);
  return handleOf(RIGHT_EDGE_HANDLE_ID, at, 'square', onDrag);
}

/** The handle that drags a position's stop up and down its own side of the entry. */
function stopHandleOf(pane: PositionPane, drag: PositionDrag): GeometricHandle {
  const at = { x: pane.entryX, y: pane.stopY };
  const onDrag = (anchors: readonly GeometricAnchor[], pointer: GeometricAnchor) =>
    levelAnchorsDragged(anchors, pointer, drag, STOP_LEVEL);
  return handleOf(STOP_HANDLE_ID, at, 'circle', onDrag);
}

/** The handle that drags a position's target up and down its own side of the entry. */
function targetHandleOf(pane: PositionPane, drag: PositionDrag): GeometricHandle {
  const at = { x: pane.entryX, y: pane.targetY };
  const onDrag = (anchors: readonly GeometricAnchor[], pointer: GeometricAnchor) =>
    levelAnchorsDragged(anchors, pointer, drag, TARGET_LEVEL);
  return handleOf(TARGET_HANDLE_ID, at, 'circle', onDrag);
}

/**
 * The anchors a dragged entry commits: its time held one bar left of the right edge at most and its price
 * inside the stop and the target, with the right edge, the stop and the target where they were.
 */
function entryAnchorsDragged(
  startAnchors: readonly GeometricAnchor[],
  pointer: GeometricAnchor,
  barSeries: TimeModel,
  drag: PositionDrag,
): GeometricAnchor[] {
  const position = positionAnchorsOf(startAnchors, drag.side);
  const dragged = timePriceOf(pointer);
  if (position === undefined || dragged === undefined) {
    return [...startAnchors];
  }
  const { stop, target } = position.prices;
  const heldPrice = holdEntry(drag.side, dragged.price, stop, target, drag.tickSize);
  if (heldPrice === undefined) {
    return [...startAnchors];
  }
  const bounds: SlotBounds = {
    latest: fractionalSlotOf(barSeries, position.rightEdgeTimeMs) - ENTRY_BARS_LEFT_OF_RIGHT_EDGE,
  };
  const timeMs = timeHeldInside(barSeries, dragged.timeMs, bounds);
  return anchorsWithMovement(startAnchors, ENTRY_ANCHOR, { timeMs, price: heldPrice });
}

/** The anchors a dragged right edge commits: its time held one bar right of the entry at the entry's price. */
function rightEdgeAnchorsDragged(
  startAnchors: readonly GeometricAnchor[],
  pointer: GeometricAnchor,
  barSeries: TimeModel,
  drag: PositionDrag,
): GeometricAnchor[] {
  const position = positionAnchorsOf(startAnchors, drag.side);
  const draggedTimeMs = timeOfAnchor(pointer);
  if (position === undefined || draggedTimeMs === undefined) {
    return [...startAnchors];
  }
  const bounds: SlotBounds = {
    earliest: fractionalSlotOf(barSeries, position.entryTimeMs) + RIGHT_EDGE_BARS_RIGHT_OF_ENTRY,
  };
  const timeMs = timeHeldInside(barSeries, draggedTimeMs, bounds);
  return anchorsWithMovement(startAnchors, RIGHT_EDGE_ANCHOR, { timeMs, price: position.prices.entry });
}

/** The anchors a level's handle commits: its price held on its own side of the entry, the rest unmoved. */
function levelAnchorsDragged(
  startAnchors: readonly GeometricAnchor[],
  pointer: GeometricAnchor,
  drag: PositionDrag,
  level: LevelDrag,
): GeometricAnchor[] {
  const position = positionAnchorsOf(startAnchors, drag.side);
  const draggedPrice = priceOfAnchor(pointer);
  if (position === undefined || draggedPrice === undefined) {
    return [...startAnchors];
  }
  const heldPrice = level.hold(drag.side, position.prices.entry, draggedPrice, drag.tickSize);
  if (heldPrice === undefined) {
    return [...startAnchors];
  }
  const moved = { timeMs: position.entryTimeMs, price: heldPrice };
  return anchorsWithMovement(startAnchors, level.anchor, moved);
}

/** The anchors with one of them replaced, the others held where the press found them. */
function anchorsWithMovement(
  startAnchors: readonly GeometricAnchor[],
  index: number,
  moved: GeometricAnchor,
): GeometricAnchor[] {
  return startAnchors.map((anchor, position) => (position === index ? moved : anchor));
}

/**
 * The dragged time while its slot stays inside `bounds`, else the time of the slot it crossed. A drag past a
 * bar limit stops at that bar rather than sliding the drawing out of shape.
 */
function timeHeldInside(barSeries: TimeModel, draggedTimeMs: number, bounds: SlotBounds): number {
  const draggedSlot = fractionalSlotOf(barSeries, draggedTimeMs);
  if (!Number.isFinite(draggedSlot)) {
    return draggedTimeMs;
  }
  const { earliest, latest } = bounds;
  if (earliest !== undefined && draggedSlot < earliest) {
    return timeAtSlot(barSeries, earliest) ?? draggedTimeMs;
  }
  if (latest !== undefined && draggedSlot > latest) {
    return timeAtSlot(barSeries, latest) ?? draggedTimeMs;
  }
  return draggedTimeMs;
}

/**
 * The times and prices a position reads from its anchors: the entry's own time and price, the right edge's
 * time and only the prices of the stop and the target, so an edit of the other parts changes nothing.
 */
export function positionAnchorsOf(
  anchors: readonly GeometricAnchor[],
  side: PositionSide,
): PositionAnchors | undefined {
  const entry = timePriceOf(anchors[ENTRY_ANCHOR]);
  const rightEdgeTimeMs = timeOfAnchor(anchors[RIGHT_EDGE_ANCHOR]);
  const stop = priceOfAnchor(anchors[STOP_ANCHOR]);
  const target = priceOfAnchor(anchors[TARGET_ANCHOR]);
  if (entry === undefined || rightEdgeTimeMs === undefined || stop === undefined || target === undefined) {
    return undefined;
  }
  return {
    entryTimeMs: entry.timeMs,
    rightEdgeTimeMs,
    prices: { side, entry: entry.price, stop, target },
  };
}

/** The four anchors a position is stored as: its entry, then its right edge, its stop and its target. */
function positionAnchorList(entryTimeMs: number, rightEdgeTimeMs: number, prices: PositionPrices): GeometricAnchor[] {
  return [
    { timeMs: entryTimeMs, price: prices.entry },
    { timeMs: rightEdgeTimeMs, price: prices.entry },
    { timeMs: entryTimeMs, price: prices.stop },
    { timeMs: entryTimeMs, price: prices.target },
  ];
}

/** The time a new position's right edge sits at, or undefined while the chart cannot place that bar. */
function rightEdgeTimeOf(host: ChartToolHost, entryTimeMs: number): number | undefined {
  const rightEdgeBarIndex = newPositionRightEdge(barSlotOf(host.barSeries, entryTimeMs), visibleBarCountOf(host));
  return rightEdgeBarIndex === undefined ? undefined : timeAtSlot(host.barSeries, rightEdgeBarIndex);
}

/** Where an outcome ends: the bar it closed on, else the last bar inside the right edge at its close. */
function outcomeEndOf(
  barSeries: TimeModel,
  outcome: PositionOutcome,
  rightEdgeBarIndex: number,
): OutcomeEnd | undefined {
  if (outcome.close !== undefined) {
    const closeBar: RenderBar | undefined = barSeries.bars[outcome.close.barIndex];
    return closeBar === undefined ? undefined : { timeSeconds: closeBar.time, price: outcome.close.price };
  }
  const lastIndex = Math.min(rightEdgeBarIndex, barSeries.bars.length - 1);
  const lastBar: RenderBar | undefined = barSeries.bars[lastIndex];
  return lastBar === undefined ? undefined : { timeSeconds: lastBar.time, price: lastBar.close };
}

/** The colour an outcome fills: the target's when the price finished on the target side of the entry. */
function outcomeLevelOf(prices: PositionPrices, endPrice: number): PositionLevelName {
  const onTargetSide = targetLevelSide(prices.side) > 0 ? endPrice > prices.entry : endPrice < prices.entry;
  return onTargetSide ? 'target' : 'stop';
}

/** Reads the chart's own bars by index: a bar right of the newest has no data. */
function barAtOf(barSeries: TimeModel): BarAt {
  return (index) => barSeries.bars[index];
}

/** The price span the pane shows, or undefined while its price scale names no positive range. */
function visiblePriceRangeOf(host: ChartToolHost): number | undefined {
  const { geometry } = host;
  const range = Math.abs(geometry.yToPrice(0) - geometry.yToPrice(geometry.viewport().chartRect.height));
  return isPositiveNumber(range) ? range : undefined;
}

/** How many bar slots the pane spans from its left edge to its right edge. */
function visibleBarCountOf(host: ChartToolHost): number {
  const width = host.geometry.viewport().chartRect.width;
  const left = slotAtX(host, 0);
  const right = slotAtX(host, width);
  if (left === undefined || right === undefined) {
    return 0;
  }
  return Math.max(0, Math.round(right - left));
}

/** The price step the chart trades in: the instrument's tick, else one unit of its last shown decimal. */
function tickSizeOf(host: ChartToolHost): number {
  return instrumentTickSizeOf(host) ?? 1 / 10 ** (host.barSeries.pricePrecision ?? FALLBACK_PRICE_PRECISION);
}

/** The time one bar slot sits at, or undefined while the chart cannot place that slot. */
function timeAtSlot(barSeries: TimeModel, slot: number): number | undefined {
  const timeMs = slotToTimeMs(barSeries, slot);
  return Number.isFinite(timeMs) ? Math.round(timeMs) : undefined;
}

/** The bar slot a pane x sits at, or undefined while the chart cannot place it. */
function slotAtX(host: ChartToolHost, x: number): number | undefined {
  const fractionalSlotAt = host.geometry.fractionalSlotAt;
  if (fractionalSlotAt !== undefined) {
    const slot = fractionalSlotAt(x);
    return slot === null ? undefined : slot;
  }
  const slot = host.geometry.slotAt(x);
  if (slot === null) {
    return undefined;
  }
  return Number.isFinite(slot) ? slot : undefined;
}

/** The price an anchor holds, or undefined while it holds none. */
function priceOfAnchor(anchor: GeometricAnchor | undefined): number | undefined {
  if (anchor === undefined || !('price' in anchor)) {
    return undefined;
  }
  return anchor.price;
}

/** The time an anchor holds, or undefined while it holds none. */
function timeOfAnchor(anchor: GeometricAnchor | undefined): number | undefined {
  if (anchor === undefined || !('timeMs' in anchor)) {
    return undefined;
  }
  return anchor.timeMs;
}

/** Whether every value is a pane coordinate the chart can place. */
function allFinite(values: readonly number[]): boolean {
  return values.every((value) => Number.isFinite(value));
}

/** The pane box two pane x and two pane y span, whichever end of each pair comes first. */
function boxBetween(x1: number, x2: number, y1: number, y2: number): PaneBox {
  return {
    left: Math.min(x1, x2),
    right: Math.max(x1, x2),
    top: Math.min(y1, y2),
    bottom: Math.max(y1, y2),
  };
}
