import type { TradingLabelTarget } from './labels/tradingLabelTypes';
import { formatPnlByUnit } from './moneyLabels';
import { dragMoney } from './positionDragPreview';
import type { OrderLine, PositionDrag, PositionHitLists, PositionLine } from './positionOverlayTypes';
import {
  HANDLE_ROW_OFFSET,
  PARTIAL_CHIP_OFFSET,
  ROW_FONT_REGULAR,
  ROW_HALF_HEIGHT,
  TRADING_COLORS,
  drawCancelChip,
  drawHandle,
  drawPartialChip,
  drawShortPriceLine,
  exitHandle,
  exitHandleLabel,
  floatingExitY,
  measureHandleWidth,
  measureQtyTagSpan,
  qtyTag,
  rowLeftFor,
  rowRectTo,
  titleCase,
  type HandleTrailing,
  type TradingHitRect,
} from './tradingOverlayDrawing';
import type { TradingDisplayOptions } from './tradingDisplayOptions';
import type { RiskSide } from '../../../../shared/bridge/types';
import { MINUS_SIGN } from '../../../../shared/format';
import { palette } from '../../../../shared/theme/palette';
import { riskRewardRatio } from '../../../../shared/trading/riskReward';

/** Gap between an order's side handle and its quantity tag. */
const TAG_GAP = 6;

/** What the row painters read from the frame being rendered. */
export interface PositionRowEnvironment {
  ctx: CanvasRenderingContext2D;
  /** Left edge of the pane. */
  chartX: number;
  /** Pane width: the rows align left, centred or right inside it. */
  chartWidth: number;
  /** What the Trading tab of the settings shows of a row, and how the rows align. */
  displayOptions: TradingDisplayOptions;
  /** Points and percent P&L need the instrument's point size. */
  pointSize: number;
  /** The group whose controls stay drawn while `tradingControls` is `hover`. */
  hoveredGroupId: string | null;
  /** Rows paint in the labels pass; the lines pass paints the short price stubs instead. */
  drawLabels: boolean;
  toY: (price: number) => number;
  inBand: (lineY: number) => boolean;
  paintRow: (
    id: string,
    level: TradingLabelTarget['level'],
    lineY: number,
    draw: (labelY: number) => TradingHitRect,
  ) => void;
  hits: PositionHitLists;
  drag: PositionDrag | null;
  /** Widest P&L amount seen per position id, so the column never shrinks back. */
  pnlColumnWidths: Map<string, number>;
}

/** The text of a handle row: its label and the segments that ride after it. */
interface RowTag {
  label: string;
  trailing?: HandleTrailing;
}

/** The ✕ echoes the P&L state, red losing and green profiting, rather than the side: a red sell ✕
 *  beside a green P&L read as a contradiction. Before the first P&L it falls back to the side colour. */
function pnlColorFor(pnl: string | undefined, sideColor: string): string {
  if (pnl === undefined) {
    return sideColor;
  }
  return pnl.startsWith(MINUS_SIGN) ? TRADING_COLORS.sell : palette.up;
}

/** Whether a row's chips and floating handles are drawn: always, or once the group is hovered or dragged. */
function controlsVisible(env: PositionRowEnvironment, groupId: string): boolean {
  return (
    env.displayOptions.tradingControls === 'always' ||
    env.hoveredGroupId === groupId ||
    (env.drag !== null && env.drag.id === groupId)
  );
}

/** The RR of two correctly sided exits; undefined while either level is missing. */
function riskRewardLabel(
  side: RiskSide,
  entry: number,
  stopLoss: number | undefined,
  takeProfit: number | undefined,
): string | undefined {
  return stopLoss !== undefined && takeProfit !== undefined
    ? riskRewardRatio(side, entry, stopLoss, takeProfit)
    : undefined;
}

/** Remembers the widest P&L amount of a position, so the units and RR never slide back to the left. */
function reservePnlColumn(env: PositionRowEnvironment, id: string, text: string): number {
  env.ctx.font = ROW_FONT_REGULAR;
  const width = Math.max(env.pnlColumnWidths.get(id) ?? 0, env.ctx.measureText(text).width);
  env.pnlColumnWidths.set(id, width);
  return width;
}

/** The lines pass stubs a hidden extended price line: from the row's right edge to the axis. */
function paintShortLine(
  env: PositionRowEnvironment,
  rowLeft: number,
  rowWidth: number,
  lineY: number,
  color: string,
): void {
  if (env.drawLabels || env.displayOptions.extendedPriceLines) {
    return;
  }
  drawShortPriceLine(env.ctx, rowLeft + rowWidth, env.chartX + env.chartWidth, lineY, color);
}

/**
 * Row x-coordinates: the handle stays anchored at the edge inset so revealed chips never shift it.
 * Left-aligned hover rows expand their chips rightward; right/center-aligned rows expand leftward.
 */
function rowLayout(
  env: PositionRowEnvironment,
  chipsOffset: number,
  contentWidth: number,
  chipsShown: boolean,
): { chipLeft: number; handleX: number; hitLeft: number; rowRight: number } {
  if (env.displayOptions.alignment === 'left' && env.displayOptions.tradingControls === 'hover' && chipsOffset > 0) {
    const handleX = rowLeftFor(env.chartX, env.chartWidth, contentWidth, 'left');
    const chipGap = HANDLE_ROW_OFFSET - ROW_HALF_HEIGHT * 2;
    const chipLeft = handleX + contentWidth + chipGap;
    return {
      chipLeft,
      handleX,
      hitLeft: handleX,
      rowRight: handleX + contentWidth + (chipsShown ? chipsOffset : 0),
    };
  }
  const fullWidth = chipsOffset + contentWidth;
  const chipLeft = rowLeftFor(env.chartX, env.chartWidth, fullWidth, env.displayOptions.alignment);
  const handleX = chipLeft + chipsOffset;
  return {
    chipLeft,
    handleX,
    hitLeft: chipsShown ? chipLeft : handleX,
    rowRight: handleX + contentWidth,
  };
}

/** The position's P&L in the unit the display options ask for; hidden turns the amount off. */
function positionPnlText(env: PositionRowEnvironment, position: PositionLine): string | undefined {
  const { displayOptions } = env;
  if (!displayOptions.profitAndLossValue || !displayOptions.positionPnl.visible) {
    return undefined;
  }
  return formatPnlByUnit(
    displayOptions.positionPnl.unit,
    position.pnl,
    position.entry,
    position.currentPrice,
    position.side,
    env.pointSize,
  );
}

/** The handle of a position row: the P&L amount when it is shown, always the volume and the RR.
 *  Undefined (no handle at all) while the P&L is shown but unknown — the ✕ stands alone then. */
function positionTag(
  env: PositionRowEnvironment,
  position: PositionLine,
  pnlText: string | undefined,
  rrLabel: string | undefined,
): RowTag | undefined {
  const units = `${position.volume} units`;
  const rr = rrLabel === undefined ? [] : [`RR ${rrLabel}`];
  if (pnlText === undefined) {
    const pnlShown = env.displayOptions.profitAndLossValue && env.displayOptions.positionPnl.visible;
    if (pnlShown) {
      return undefined;
    }
    return { label: units, trailing: rr.length > 0 ? { amount: { text: '', width: 0 }, parts: rr } : undefined };
  }
  const amount = { text: pnlText, width: reservePnlColumn(env, position.id, pnlText) };
  return { label: 'P&L ', trailing: { amount, parts: [units, ...rr] } };
}

/** A live position row: ✕ (plus ▾ when partial close is available) and the P&L handle. */
export function paintPositionEntryRow(
  env: PositionRowEnvironment,
  position: PositionLine,
  entryY: number,
  stopLoss: number | undefined,
  takeProfit: number | undefined,
): void {
  const { ctx, hits } = env;
  const sideColor = position.side === 'buy' ? TRADING_COLORS.buy : TRADING_COLORS.sell;
  const pnlText = positionPnlText(env, position);
  const rrLabel = riskRewardLabel(position.side, position.entry, stopLoss, takeProfit);
  const tag = positionTag(env, position, pnlText, rrLabel);
  const chips = controlsVisible(env, position.id);
  if (!chips && tag === undefined) {
    return;
  }
  // The ▾ sits beside the ✕; without a handle the chips are the whole row.
  const partialShift = position.partialClose ? PARTIAL_CHIP_OFFSET : 0;
  const chipsOffset = tag === undefined ? 0 : HANDLE_ROW_OFFSET + partialShift;
  const contentWidth =
    tag === undefined ? ROW_HALF_HEIGHT * 2 + partialShift : measureHandleWidth(ctx, tag.label, tag.trailing);
  const { chipLeft, handleX, hitLeft, rowRight } = rowLayout(env, chipsOffset, contentWidth, chips);

  if (!env.drawLabels) {
    paintShortLine(env, hitLeft, rowRight - hitLeft, entryY, sideColor);
    return;
  }

  const pnlColor = pnlColorFor(pnlText, sideColor);
  env.paintRow(position.id, 'entry', entryY, (labelY) => {
    if (chips) {
      const chipCenter = chipLeft + ROW_HALF_HEIGHT;
      hits.posCloses.push({ id: position.id, ...drawCancelChip(ctx, chipCenter, labelY, pnlColor) });
      if (position.partialClose) {
        const partialX = chipCenter + PARTIAL_CHIP_OFFSET;
        hits.posPartials.push({ id: position.id, ...drawPartialChip(ctx, partialX, labelY, pnlColor) });
      }
    }
    if (tag === undefined) {
      return rowRectTo(hitLeft, labelY, rowRight);
    }
    // Tip: UP for long, DOWN for short. RR follows the previewed exits, so dragging SL/TP updates it live.
    const tipDown = position.side !== 'buy';
    drawHandle(ctx, handleX, labelY, tag.label, pnlColor, tipDown, tag.trailing);
    return rowRectTo(hitLeft, labelY, rowRight);
  });
}

/** A pending order row: ✕ cancel chip, side marker, then the "⋮⋮  |  qty  |  Kind" tag. */
export function paintOrderEntryRow(
  env: PositionRowEnvironment,
  order: OrderLine,
  orderId: string,
  price: number,
  lineY: number,
  stopLoss: number | undefined,
  takeProfit: number | undefined,
): void {
  const { ctx, hits } = env;
  const sideColor = order.side === 'buy' ? TRADING_COLORS.buy : TRADING_COLORS.sell;
  const sideLabel = order.side === 'buy' ? 'Buy' : 'Sell';
  const rrLabel = riskRewardLabel(order.side, price, stopLoss, takeProfit);
  const tagText = `⋮⋮  |  ${order.quantity}  |  ${titleCase(order.label)}${rrLabel ? `  |  RR ${rrLabel}` : ''}`;
  const chips = controlsVisible(env, orderId);
  const contentWidth = measureHandleWidth(ctx, sideLabel) + TAG_GAP + measureQtyTagSpan(ctx, tagText);
  const { chipLeft, handleX, hitLeft, rowRight } = rowLayout(env, HANDLE_ROW_OFFSET, contentWidth, chips);

  if (!env.drawLabels) {
    paintShortLine(env, hitLeft, rowRight - hitLeft, lineY, sideColor);
    return;
  }

  env.paintRow(orderId, 'entry', lineY, (labelY) => {
    if (chips) {
      const chipCenter = chipLeft + ROW_HALF_HEIGHT;
      hits.orderCancels.push({ id: order.id, ...drawCancelChip(ctx, chipCenter, labelY, sideColor) });
    }
    // Same handle box as the order preview: tip up for buy, down for sell.
    const sideBox = drawHandle(ctx, handleX, labelY, sideLabel, sideColor, order.side !== 'buy');
    qtyTag(ctx, sideBox.x + sideBox.w + TAG_GAP, labelY, tagText, sideColor);
    return rowRectTo(hitLeft, labelY, rowRight);
  });
}

export interface ExitRowInput {
  kind: 'sl' | 'tp';
  /** Overlay id: the position id, or the `order:` prefixed id for an order. */
  id: string;
  side: RiskSide;
  /** Price the row paints at (the drag preview when this level is being dragged); undefined floats the handle. */
  level: number | undefined;
  /** The level the position or order really carries; only a set level gets a ✕ chip and a grab line. */
  setLevel: number | undefined;
  /** Committed money label, replaced by the live one while this level is dragged. */
  money: string | undefined;
  /** Y of the entry row or order line the handle tip points toward. */
  entryY: number;
  /** Price the level is measured from for a points or percent P&L (the position entry or the order price). */
  entryPrice: number;
}

/** The SL/TP amount in the unit the display options ask for; hidden leaves the plain SL/TP handle. */
function bracketMoneyText(
  env: PositionRowEnvironment,
  input: ExitRowInput,
  rawMoney: string | undefined,
): string | undefined {
  const { displayOptions } = env;
  if (!displayOptions.profitAndLossValue || !displayOptions.bracketPnl.visible || input.level === undefined) {
    return undefined;
  }
  return formatPnlByUnit(
    displayOptions.bracketPnl.unit,
    rawMoney,
    input.entryPrice,
    input.level,
    input.side,
    env.pointSize,
  );
}

/** One SL/TP row: a set level paints its ✕ + money handle and a grab line, a missing one floats a plain handle. */
export function paintExitRow(env: PositionRowEnvironment, input: ExitRowInput): void {
  const { ctx, hits } = env;
  const { kind, id, entryY } = input;
  const clears = kind === 'sl' ? hits.slClears : hits.tpClears;
  const lines = kind === 'sl' ? hits.slLines : hits.tpLines;
  const handles = kind === 'sl' ? hits.slHandles : hits.tpHandles;
  const color = kind === 'sl' ? TRADING_COLORS.sl : TRADING_COLORS.tp;
  const money = bracketMoneyText(env, input, dragMoney(env.drag, kind, id, input.money));
  const chips = controlsVisible(env, id);
  const chipsShown = chips && input.setLevel !== undefined;
  const contentWidth = measureHandleWidth(ctx, exitHandleLabel(kind, money));
  const { chipLeft, handleX, hitLeft, rowRight } = rowLayout(env, HANDLE_ROW_OFFSET, contentWidth, chipsShown);

  if (input.level === undefined) {
    // A floating handle is part of the revealed controls: nothing floats while they are hidden.
    if (!chips) {
      return;
    }
    const floatingY = floatingExitY(entryY, kind, input.side);
    if (!env.inBand(floatingY)) {
      return;
    }
    if (env.drawLabels) {
      env.paintRow(id, kind, floatingY, (labelY) => {
        const box = exitHandle(ctx, handleX, labelY, kind, money, entryY);
        handles.push({ id, ...box });
        return box;
      });
    }
    return;
  }

  const levelY = env.toY(input.level);
  if (!env.inBand(levelY)) {
    return;
  }
  if (env.drawLabels) {
    env.paintRow(id, kind, levelY, (labelY) => {
      if (chipsShown) {
        clears.push({ id, ...drawCancelChip(ctx, chipLeft + ROW_HALF_HEIGHT, labelY, color) });
      }
      exitHandle(ctx, handleX, labelY, kind, money, entryY);
      return rowRectTo(hitLeft, labelY, rowRight);
    });
  }
  paintShortLine(env, hitLeft, rowRight - hitLeft, levelY, color);
  if (input.setLevel !== undefined) {
    lines.push({ id, y: levelY });
  }
}
