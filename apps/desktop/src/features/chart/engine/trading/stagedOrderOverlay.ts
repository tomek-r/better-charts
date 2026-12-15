import { paintTradingLabel } from './labels/paintTradingLabel';
import type { TradingLabelHit, TradingLabelLayoutState, TradingLabelTarget } from './labels/tradingLabelTypes';
import type { OverlayRenderer } from '../surface/overlayRenderer';
import type { RiskSide } from '../../../../shared/bridge/types';
import { isPositiveFinite } from '../../../../shared/finiteNumber';
import { formatPnlByUnit } from './moneyLabels';
import type { StagedSlBand } from './stopLossClamp';
import { palette } from '../../../../shared/theme/palette';
import { DEFAULT_TRADING_DISPLAY_OPTIONS, type TradingDisplayOptions } from './tradingDisplayOptions';
import {
  bindViewportHit,
  drawBracketConnector,
  drawCancelChip,
  drawHandle,
  drawShortPriceLine,
  exitHandleLabel,
  fillRiskZone,
  HANDLE_ROW_OFFSET,
  measureHandleWidth,
  measureQtyTagSpan,
  qtyTag,
  ROW_HALF_HEIGHT,
  rowLeftFor,
  rowRectTo,
  TRADING_COLORS,
  type TradingHitCircle,
  type TradingHitRect,
  type OverlayPass,
} from './tradingOverlayDrawing';

/**
 * TradingView-style staged-order widget, drawn as a `ui`-layer overlay. Native
 * price-axis labels render outside the chart pane. The overlay ONLY paints: all
 * input goes through capture-phase pointer/touch handlers bound to the
 * chart host by the chart workspace pointer effects, which hit-test against the geometry recorded here on every frame
 * (`state.hit`, ±6px grab). Nothing is ever dispatched from this widget — it
 * only mirrors the ticket fields (entry / slOn+stopLoss / tpOn+takeProfit).
 *
 * Rendering and input use chart-host CSS pixels. The series primitive handles
 * Retina backing-store scaling; capture handlers claim only actual gestures.
 */

export interface StagedOrderLevels {
  side: RiskSide;
  /** NaN hides the widget (ticket price cleared while staged). */
  entry: number;
  /** null = level unset (no line drawn, handle floats near the entry line). */
  stopLoss: number | null;
  takeProfit: number | null;
  volume: string;
  orderKindLabel: string;
  /** Signed money at the level ('-$50' / '+$60') in the ACCOUNT currency.
   *  Only for SET levels — undefined keeps the plain "SL"/"TP" handle (owner:
   *  "only when both TP and SL are set"). */
  slMoney?: string;
  tpMoney?: string;
  /** Risk:reward ratio, shown only when both correctly sided exit levels exist. */
  riskRewardLabel?: string;
  /** Risk sizing only; absent in units mode or without usable broker metadata. */
  slBand?: StagedSlBand;
}

import type { StagedOrderQuote } from './stagedOrderKind';

export interface StagedOrderState {
  /** null = not staged. Mirrored from the order ticket draft. */
  order: StagedOrderLevels | null;
  /** Why no SL is allowed (empty band); set by the gestures during an SL drag, cleared on release. */
  slClampHint?: string;
  /** The band edge currently holding the SL drag; its permanent label is emphasised. */
  slClampEdge?: 'near' | 'far';
  /** Instrument digits used for every price the widget formats. */
  digits: number;
  /** Price units in one point, which the points P&L divides by; the digits' last place when unreported. */
  pointSize?: number;
  tickSize?: number;
  /** What the Trading tab of the settings shows of the draft rows, and how they align. */
  displayOptions?: TradingDisplayOptions;
  /** Epoch ms when the current bar closes — drives the axis countdown tag. */
  barCloseAt?: number;
  currentPrice?: number;
  quote?: StagedOrderQuote;
  /** Fresh geometry every paint; read by the host pointer handlers. */
  hit: {
    labels?: TradingLabelHit[];
    chartRect?: { x: number; y: number; width: number; height: number };
    /** Viewport px → price inverse transform from the last paint. */
    toPrice?: (y: number) => number;
    entryLineY?: number;
    /** Set SL/TP line y — the WHOLE line is draggable (order-price-line rule),
     *  not just the small handle box. */
    slLineY?: number;
    tpLineY?: number;
    /** Viewport y of the allowed-SL band edges (risk sizing only). */
    slBandY?: { nearY: number; farY: number };
    /** Painted band edge labels (viewport px). Informational only: never a grab target. */
    slBandLabels?: Array<TradingHitRect & { edge: 'near' | 'far'; text: string; held: boolean }>;
    entryCancel?: TradingHitCircle;
    slHandle?: TradingHitRect;
    slCancel?: TradingHitCircle;
    tpHandle?: TradingHitRect;
    tpCancel?: TradingHitCircle;
    /** Viewport snapshots for the dev-only test helper (pan/zoom assertions). */
    priceRange?: { min: number; max: number };
    /** zoom() mutates barWidth — test watches this. */
    barWidth?: number;
    offset?: number;
    visibleRange?: { from: number; to: number };
  };
}

/** ±px slop around painted geometry when hit-testing pointerdown. */
export const STAGED_GRAB = 6;

export function hitCircle(circle: TradingHitCircle | undefined, x: number, y: number): boolean {
  if (!circle) {
    return false;
  }
  return Math.hypot(x - circle.x, y - circle.y) <= circle.r + STAGED_GRAB;
}

export function hitRect(rect: TradingHitRect | undefined, x: number, y: number): boolean {
  if (!rect) {
    return false;
  }
  return (
    x >= rect.x - STAGED_GRAB &&
    x <= rect.x + rect.w + STAGED_GRAB &&
    y >= rect.y - STAGED_GRAB &&
    y <= rect.y + rect.h + STAGED_GRAB
  );
}

/** Draws a cancel chip and records it for the host pointer handlers. */
function cancelChip(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  color: string,
  hit: StagedOrderState['hit'],
  key: 'entryCancel' | 'slCancel' | 'tpCancel',
) {
  hit[key] = drawCancelChip(ctx, cx, cy, color);
}

/** Dotted line across the pane at each edge of the allowed-SL band; nothing is shaded. */
function paintBandEdgeLines(
  ctx: CanvasRenderingContext2D,
  chartRect: { x: number; y: number; width: number; height: number },
  { nearY, farY }: { nearY: number; farY: number },
) {
  const { x, y, width, height } = chartRect;
  ctx.save();
  ctx.globalAlpha = 0.7;
  ctx.strokeStyle = palette.muted;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  for (const edgeY of [farY, nearY]) {
    if (edgeY >= y && edgeY <= y + height) {
      ctx.beginPath();
      ctx.moveTo(x, Math.round(edgeY) + 0.5);
      ctx.lineTo(x + width, Math.round(edgeY) + 0.5);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Gap between the right end of a band text and the price axis, and between a band text and its line. */
const BAND_TEXT_AXIS_INSET = 6;
const BAND_TEXT_LINE_OFFSET = 9;
const BAND_TEXT_HEIGHT = 14;

/**
 * Plain muted text ("Min SL" / "Max SL") at the right end of a band edge line, right-aligned just left of the
 * price axis. `outward` (+1 = down the screen, -1 = up) puts it on the side of its line that is OUTSIDE the
 * allowed SL zone, a few px from the line, so it never covers where the SL can sit. It is not a handle: it
 * takes no part in the handle label layout and records no grab area. `held` marks the edge holding the SL drag.
 */
function paintBandText(
  ctx: CanvasRenderingContext2D,
  chartRect: { x: number; width: number },
  lineY: number,
  outward: 1 | -1,
  text: string,
  held: boolean,
): TradingHitRect {
  ctx.font = '400 11px system-ui, sans-serif';
  const w = ctx.measureText(text).width;
  const centerY = lineY + outward * BAND_TEXT_LINE_OFFSET;
  const box = {
    x: chartRect.x + chartRect.width - BAND_TEXT_AXIS_INSET - w,
    y: centerY - BAND_TEXT_HEIGHT / 2,
    w,
    h: BAND_TEXT_HEIGHT,
  };
  ctx.fillStyle = held ? palette.warnText : palette.textLabel;
  ctx.textAlign = 'left';
  ctx.fillText(text, box.x, centerY + 0.5);
  return box;
}

/** Short pill beside the SL handle explaining why no SL level is allowed (empty band). */
function paintClampHint(ctx: CanvasRenderingContext2D, handle: TradingHitRect, text: string) {
  const width = ctx.measureText(text).width + 16;
  const left = handle.x + handle.w + 8;
  const top = handle.y;
  ctx.fillStyle = TRADING_COLORS.surface;
  ctx.fillRect(left, top, width, handle.h);
  ctx.strokeStyle = palette.warn;
  ctx.lineWidth = 1;
  ctx.strokeRect(left + 0.5, top + 0.5, width - 1, handle.h - 1);
  ctx.fillStyle = palette.warnText;
  ctx.fillText(text, left + 8, top + handle.h / 2 + 0.5);
}

/** Gap between a row's side handle and the pointed quantity tag that follows it. */
const TAG_GAP = 6;
/** The row's right edge sits this far past the quantity tag's tip. */
const TAG_TAIL_GAP = 2;

/** Width of a row that starts with its ✕ chip and then a handle of `label`. */
function handleRowWidth(ctx: CanvasRenderingContext2D, label: string): number {
  return HANDLE_ROW_OFFSET + measureHandleWidth(ctx, label);
}

/** The text of an SL/TP handle: the bracket P&L in the unit the Trading tab names, else the plain "SL"/"TP". */
function bracketHandleLabel(
  displayOptions: TradingDisplayOptions,
  order: StagedOrderLevels,
  kind: 'sl' | 'tp',
  level: number,
  pointSize: number,
): string {
  const showBracket = displayOptions.profitAndLossValue && displayOptions.bracketPnl.visible;
  if (!showBracket) {
    return exitHandleLabel(kind, undefined);
  }
  const money = kind === 'sl' ? order.slMoney : order.tpMoney;
  const unit = displayOptions.bracketPnl.unit;
  const formatted = formatPnlByUnit(unit, money, order.entry, level, order.side, pointSize);
  return exitHandleLabel(kind, formatted);
}

/** Right edge of the widest painted row: the vertical bracket connector hugs it. */
function widestRowRight(rowRights: readonly number[]): number | undefined {
  if (rowRights.length === 0) {
    return undefined;
  }
  return Math.max(...rowRights);
}

export function createStagedOrderOverlay(
  state: StagedOrderState,
  pass: OverlayPass,
  labels?: TradingLabelLayoutState,
): OverlayRenderer {
  return {
    // `ui` layer: row widgets render without a chartRect clip; native price
    // labels are rendered by Lightweight Charts.
    id: `staged-order-${pass}`,
    render(ctx, { viewport }) {
      const { x, y, width, height } = viewport.chartRect;
      // Two-pass z-index (features/chart/engine/surface/buildChartPlugins.ts): this pass paints risk zones; the
      // native price lines are managed by PriceLineController. The other pass
      // paints row labels.
      const drawLines = pass === 'lines';
      const drawLabels = pass === 'labels';
      const { min, max } = viewport.priceRange;
      const hit: StagedOrderState['hit'] = { labels: [] };
      const row = (level: TradingLabelTarget['level'], lineY: number, draw: (labelY: number) => TradingHitRect) =>
        paintTradingLabel(ctx, viewport, hit.labels!, { source: 'staged', id: 'draft', level }, lineY, draw, labels);
      // Viewport snapshots for the dev test helper (pan/zoom E2E assertions).
      hit.priceRange = { min, max };
      hit.barWidth = viewport.barWidth;
      hit.offset = viewport.offset;
      hit.visibleRange = { from: viewport.visibleRange.from, to: viewport.visibleRange.to };

      if (!bindViewportHit(hit, viewport)) {
        state.hit = hit;
        return;
      }
      const toY = viewport.priceToY;

      const order = state.order;
      if (!order || !isPositiveFinite(order.entry)) {
        state.hit = hit;
        // Valid exit levels remain visible through native price lines while
        // the entry is temporarily cleared during ticket editing.
        return;
      }

      const displayOptions = state.displayOptions ?? DEFAULT_TRADING_DISPLAY_OPTIONS;
      const pointSize = state.pointSize ?? 10 ** -state.digits;
      const sideColor = order.side === 'buy' ? TRADING_COLORS.buy : TRADING_COLORS.sell;
      const entryY = toY(order.entry);
      // Right edge of every row this pass paints: the bracket connector groups them.
      const rowRights: number[] = [];

      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, width, height);
      ctx.clip();
      ctx.textBaseline = 'middle';
      // Deterministic text state: the chart leaves textAlign wherever its own
      // label pass ended, and a handle drawn before any cancelChip used to
      // inherit 'center' — which shoved the ⋮⋮ grip half out of its box.
      ctx.textAlign = 'left';

      // Risk zones (same language the owner approved on the draft overlay):
      // entry↔SL red/brown, entry↔TP green, 12% fill.
      const zone = (level: number | null, color: string) => {
        if (level === null || !Number.isFinite(level)) {
          return;
        }
        fillRiskZone(ctx, viewport.chartRect, entryY, toY(level), color);
      };
      const band = order.slBand && !order.slBand.empty ? order.slBand : undefined;
      if (band) {
        hit.slBandY = { nearY: toY(band.nearPrice), farY: toY(band.farPrice) };
      }
      if (drawLines) {
        zone(order.stopLoss, TRADING_COLORS.sl);
        zone(order.takeProfit, TRADING_COLORS.tp);
        if (band && hit.slBandY) {
          paintBandEdgeLines(ctx, viewport.chartRect, hit.slBandY);
        }
      }
      // ── ENTRY line + inline chips: (✕) unstage · side pill · pointed qty tag.
      // Draw first so the TP/SL handles remain visible above the price handle
      // when their hit boxes overlap it.
      const inView = entryY >= y - 20 && entryY <= y + height + 20;
      if (inView) {
        const sideLabel = order.side === 'buy' ? 'Buy' : 'Sell';
        const qty = order.volume.trim() || '—';
        const tagText =
          `⋮⋮  |  ${qty}  |  ${order.orderKindLabel}` +
          (order.riskRewardLabel ? `  |  RR ${order.riskRewardLabel}` : '');
        const rowWidth = handleRowWidth(ctx, sideLabel) + TAG_GAP + measureQtyTagSpan(ctx, tagText) + TAG_TAIL_GAP;
        const rowLeft = rowLeftFor(x, width, rowWidth, displayOptions.alignment);
        if (drawLines && !displayOptions.extendedPriceLines) {
          drawShortPriceLine(ctx, rowLeft + rowWidth, x + width, entryY, sideColor);
        }
        if (drawLabels) {
          rowRights.push(rowLeft + rowWidth);
          row('entry', entryY, (labelY) => {
            cancelChip(ctx, rowLeft + ROW_HALF_HEIGHT, labelY, sideColor, hit, 'entryCancel');

            // Side marker (visual only — side is owned by the ticket quote row) in
            // the SAME handle style as the SL/TP boxes (owner: the marker must look
            // the same before the entry into the transaction). Tip: UP for long,
            // DOWN for short.
            const sideBox = drawHandle(
              ctx,
              rowLeft + HANDLE_ROW_OFFSET,
              labelY,
              sideLabel,
              sideColor,
              order.side !== 'buy',
            );

            // Pointed tag: grip dots + qty + order type, " | " separators (TV look).
            const tagX = sideBox.x + sideBox.w + TAG_GAP;
            const tagRight = qtyTag(ctx, tagX, labelY, tagText, sideColor) + TAG_TAIL_GAP;
            return rowRectTo(rowLeft, labelY, tagRight);
          });
        }

        hit.entryLineY = entryY;
      }

      // ── SL/TP exits: dotted line and cancel chip when set, handle always present.
      // An unset handle floats on its own side of the entry line FOR THE ORDER SIDE
      // (SELL: SL is above entry, handle above with tip pointing down at the line;
      //  BUY: SL is below entry, handle below with tip pointing up; TP mirrors it).
      // The tip always points AT the entry line: down when above, up when below.

      /** Records the painted handle, so the host pointer handlers can grab it. */
      const recordHandle = (kind: 'sl' | 'tp', box: TradingHitRect) => {
        if (kind === 'sl') {
          hit.slHandle = box;
        } else {
          hit.tpHandle = box;
        }
      };

      /** An unset level: a plain handle floats beside the entry line, its tip pointing at that line. */
      const paintFloatingExit = (kind: 'sl' | 'tp', color: string) => {
        const floatAbove = kind === 'sl' ? order.side === 'sell' : order.side === 'buy';
        const floatY = floatAbove ? entryY - 30 : entryY + 30;
        if (!drawLabels || floatY < y - 4 || floatY > y + height + 4) {
          return;
        }
        const label = kind === 'sl' ? 'SL' : 'TP';
        const rowWidth = handleRowWidth(ctx, label);
        const rowLeft = rowLeftFor(x, width, rowWidth, displayOptions.alignment);
        rowRights.push(rowLeft + rowWidth);
        row(kind, floatY, (labelY) => {
          const box = drawHandle(ctx, rowLeft + HANDLE_ROW_OFFSET, labelY, label, color, floatAbove);
          recordHandle(kind, box);
          return box;
        });
      };

      /** A set level: ✕ chip and labelled handle on the level's line, which is a grab line of its own. */
      const paintSetExit = (kind: 'sl' | 'tp', level: number, color: string) => {
        const levelY = toY(level);
        if (levelY < y - 20 || levelY > y + height + 20) {
          return;
        }
        const label = bracketHandleLabel(displayOptions, order, kind, level, pointSize);
        const rowWidth = handleRowWidth(ctx, label);
        const rowLeft = rowLeftFor(x, width, rowWidth, displayOptions.alignment);
        if (drawLines && !displayOptions.extendedPriceLines) {
          drawShortPriceLine(ctx, rowLeft + rowWidth, x + width, levelY, color);
        }
        if (drawLabels) {
          rowRights.push(rowLeft + rowWidth);
          const cancelKey = kind === 'sl' ? 'slCancel' : 'tpCancel';
          row(kind, levelY, (labelY) => {
            cancelChip(ctx, rowLeft + ROW_HALF_HEIGHT, labelY, color, hit, cancelKey);
            const box = drawHandle(ctx, rowLeft + HANDLE_ROW_OFFSET, labelY, label, color, labelY < entryY);
            recordHandle(kind, box);
            if (kind === 'sl' && state.slClampHint) {
              paintClampHint(ctx, box, state.slClampHint);
            }
            return rowRectTo(rowLeft, labelY, box.x + box.w);
          });
        }
        if (kind === 'sl') {
          hit.slLineY = levelY;
        } else {
          hit.tpLineY = levelY;
        }
      };

      const paintExit = (kind: 'sl' | 'tp', level: number | null, color: string) => {
        if (isPositiveFinite(level)) {
          paintSetExit(kind, level, color);
          return;
        }
        paintFloatingExit(kind, color);
      };
      paintExit('sl', order.stopLoss, TRADING_COLORS.sl);
      paintExit('tp', order.takeProfit, TRADING_COLORS.tp);

      // Staged rows always show their controls, so the connector groups them on every labels pass where an exit
      // level is set — it is not gated on hover or drag.
      const slY = isPositiveFinite(order.stopLoss) ? toY(order.stopLoss) : undefined;
      const tpY = isPositiveFinite(order.takeProfit) ? toY(order.takeProfit) : undefined;
      if (drawLabels && (slY !== undefined || tpY !== undefined)) {
        drawBracketConnector(ctx, {
          chartX: x,
          chartWidth: width,
          alignment: displayOptions.alignment,
          entryY,
          entryColor: sideColor,
          slY,
          tpY,
          rowRight: widestRowRight(rowRights),
        });
      }

      // Band texts are painted straight at their own line, never through the shared handle label queue, so
      // they cannot displace any handle. They sit on opposite sides of the band (never over each other).
      if (drawLabels && band && hit.slBandY) {
        const slBandLabels: NonNullable<StagedOrderState['hit']['slBandLabels']> = [];
        hit.slBandLabels = slBandLabels;
        const farIsBelow = hit.slBandY.farY > hit.slBandY.nearY;
        for (const edge of ['far', 'near'] as const) {
          const edgeY = edge === 'far' ? hit.slBandY.farY : hit.slBandY.nearY;
          if (edgeY < y || edgeY > y + height) {
            continue;
          }
          const text = edge === 'far' ? 'Max SL' : 'Min SL';
          const outward = (edge === 'far') === farIsBelow ? 1 : -1;
          const held = state.slClampEdge === edge;
          slBandLabels.push({
            edge,
            text,
            held,
            ...paintBandText(ctx, viewport.chartRect, edgeY, outward, text, held),
          });
        }
      }

      ctx.restore();
      state.hit = hit;
    },
  };
}
