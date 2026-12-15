import type { TradingLabelHit, TradingLabelLayoutState, TradingLabelTarget } from './labels/tradingLabelTypes';
import { paintTradingLabel } from './labels/paintTradingLabel';
import { orderOverlayId } from './overlayIds';
import { dragPrice, orderExitPrices } from './positionDragPreview';
import {
  controlsVisible,
  paintExitRow,
  paintOrderEntryRow,
  paintPositionEntryRow,
  type PositionRowEnvironment,
} from './positionRows';
import type { PositionHitLists, PositionOverlayState } from './positionOverlayTypes';
import type { RiskSide } from '../../../../shared/bridge/types';
import { DEFAULT_TRADING_DISPLAY_OPTIONS } from './tradingDisplayOptions';
import {
  bindViewportHit,
  type OverlayPass,
  type TradingHitRect,
  drawBracketConnector,
  TRADING_COLORS,
} from './tradingOverlayDrawing';
import type { OverlayRenderer } from '../surface/overlayRenderer';

/** Every hit list the painter fills, empty: a frame either paints them or reports nothing to hit. */
function emptyHitLists(): PositionHitLists {
  return {
    orderLines: [],
    positionLines: [],
    slLines: [],
    tpLines: [],
    slHandles: [],
    tpHandles: [],
    posCloses: [],
    posPartials: [],
    posReverses: [],
    orderCancels: [],
    slClears: [],
    tpClears: [],
  };
}

/** The geometry and colours of one group's bracket connector (a position or a pending order). */
interface GroupConnectorInput {
  /** Environment of the frame being painted: the canvas, the pane geometry and the labels pass flag. */
  readonly env: PositionRowEnvironment;
  /** Group whose controls must be visible for the connector to paint. */
  readonly groupId: string;
  readonly side: RiskSide;
  readonly entryY: number;
  readonly sl: number | undefined;
  readonly tp: number | undefined;
  /** Right edges of the group's entry, SL and TP rows, where those rows were painted. */
  readonly rowRights: readonly (number | undefined)[];
}

/**
 * The connector that sits beside a group's widest row, linking its entry price line to the SL/TP levels it
 * has set. It paints only on the labels pass, and only while the group shows its controls.
 */
function paintGroupConnector(input: GroupConnectorInput): void {
  const { env, groupId, side, entryY, sl, tp, rowRights } = input;
  if (!env.drawLabels || !controlsVisible(env, groupId) || (sl === undefined && tp === undefined)) {
    return;
  }
  const paintedRights = rowRights.filter((right): right is number => right !== undefined);
  drawBracketConnector(env.ctx, {
    chartX: env.chartX,
    chartWidth: env.chartWidth,
    alignment: env.displayOptions.alignment,
    entryY,
    entryColor: side === 'buy' ? TRADING_COLORS.buy : TRADING_COLORS.sell,
    slY: sl !== undefined ? env.toY(sl) : undefined,
    tpY: tp !== undefined ? env.toY(tp) : undefined,
    rowRight: paintedRights.length > 0 ? Math.max(...paintedRights) : undefined,
  });
}

export function createPositionOverlay(
  state: PositionOverlayState,
  pass: OverlayPass,
  labels?: TradingLabelLayoutState,
): OverlayRenderer {
  // Size the P&L column from actual amounts only. Wider values expand it;
  // shorter values never move the units and RR back to the left.
  // (Each pass owns its own map, so the two renderers never share widths.)
  const pnlColumnWidths = new Map<string, number>();
  return {
    // `ui` layer: row widgets render over the chart. Two-pass z-order (`lines`
    // before `labels`, features/chart/engine/surface/buildChartPlugins.ts) keeps risk zones beneath row labels;
    // native price lines and their axis labels render below this primitive.
    id: `position-overlay-${pass}`,
    render(ctx, { viewport }) {
      const { x, y, width, height } = viewport.chartRect;
      const drawLabels = pass === 'labels';
      const displayOptions = state.displayOptions ?? DEFAULT_TRADING_DISPLAY_OPTIONS;
      const labelHits: TradingLabelHit[] = [];
      const hit: PositionOverlayState['hit'] = { labels: labelHits };

      if (!bindViewportHit(hit, viewport)) {
        state.hit = hit;
        return;
      }
      const hitLists = emptyHitLists();
      Object.assign(hit, hitLists);
      if (!displayOptions.positionsAndOrders) {
        state.hit = hit;
        return;
      }
      const toY = viewport.priceToY;

      const inBand = (lineY: number) => lineY >= y && lineY <= y + height;
      const drag = state.drag;
      const env: PositionRowEnvironment = {
        ctx,
        chartX: x,
        chartWidth: width,
        displayOptions,
        pointSize: state.pointSize ?? 10 ** -state.digits,
        hoveredGroupId: state.hoveredGroupId ?? null,
        drawLabels,
        toY,
        inBand,
        paintRow: (
          id: string,
          level: TradingLabelTarget['level'],
          lineY: number,
          draw: (labelY: number) => TradingHitRect,
        ) => paintTradingLabel(ctx, viewport, labelHits, { source: 'trading', id, level }, lineY, draw, labels),
        hits: hitLists,
        drag,
        pnlColumnWidths,
      };

      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, width, height);
      ctx.clip();
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';

      for (const pos of state.positions) {
        const entryY = toY(pos.entry);
        const sl = dragPrice(drag, 'sl', pos.id, pos.stopLoss);
        const tp = dragPrice(drag, 'tp', pos.id, pos.takeProfit);
        let entryRight: number | undefined;
        if (inBand(entryY)) {
          entryRight = paintPositionEntryRow(env, pos, entryY, sl, tp);
          hitLists.positionLines.push({ id: pos.id, y: entryY });
        }
        const slRight = paintExitRow(env, {
          kind: 'sl',
          id: pos.id,
          side: pos.side,
          level: sl,
          setLevel: pos.stopLoss,
          money: pos.slMoney,
          entryY,
          entryPrice: pos.entry,
        });
        const tpRight = paintExitRow(env, {
          kind: 'tp',
          id: pos.id,
          side: pos.side,
          level: tp,
          setLevel: pos.takeProfit,
          money: pos.tpMoney,
          entryY,
          entryPrice: pos.entry,
        });
        paintGroupConnector({
          env,
          groupId: pos.id,
          side: pos.side,
          entryY,
          sl,
          tp,
          rowRights: [entryRight, slRight, tpRight],
        });
      }
      // Forget widths of positions that are gone (ids may be recycled later).
      const livePositionIds = new Set(state.positions.map((pos) => pos.id));
      for (const id of pnlColumnWidths.keys()) {
        if (!livePositionIds.has(id)) {
          pnlColumnWidths.delete(id);
        }
      }

      // Pending orders: the same staged row at the order price (no P&L). Exit
      // hit ids carry the `order:` prefix so the drag handler can pick the
      // right flow; the modify wire carries stop_loss/take_profit for orders too.
      for (const order of state.orders) {
        const price = dragPrice(drag, 'order', order.id, order.price) ?? order.price;
        const orderId = orderOverlayId(order.id);
        const { stopLoss: sl, takeProfit: tp } = orderExitPrices(drag, order);
        const lineY = toY(price);
        let entryRight: number | undefined;
        if (inBand(lineY)) {
          entryRight = paintOrderEntryRow(env, order, orderId, price, lineY, sl, tp);
          hitLists.orderLines.push({ id: order.id, y: lineY });
        }
        const slRight = paintExitRow(env, {
          kind: 'sl',
          id: orderId,
          side: order.side,
          level: sl,
          setLevel: order.stopLoss,
          money: order.slMoney,
          entryY: lineY,
          entryPrice: price,
        });
        const tpRight = paintExitRow(env, {
          kind: 'tp',
          id: orderId,
          side: order.side,
          level: tp,
          setLevel: order.takeProfit,
          money: order.tpMoney,
          entryY: lineY,
          entryPrice: price,
        });
        paintGroupConnector({
          env,
          groupId: orderId,
          side: order.side,
          entryY: lineY,
          sl,
          tp,
          rowRights: [entryRight, slRight, tpRight],
        });
      }

      ctx.restore();

      state.hit = hit;
    },
  };
}
