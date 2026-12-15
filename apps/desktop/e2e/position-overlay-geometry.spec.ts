import { test, expect } from '@playwright/test';
import { GOLDEN } from './helpers/positionOverlayGolden';
import {
  describeOps,
  hitData,
  renderFrames,
  scenarios,
  viewport,
  type RenderedOverlay,
} from './helpers/positionOverlayScenarios';
import { createRecordingCtx, renderArgsFor, type PaintOp } from './helpers/overlayHarness';
import {
  createStagedOrderOverlay,
  type StagedOrderLevels,
  type StagedOrderState,
} from '../src/features/chart/engine/trading/stagedOrderOverlay';
import {
  DEFAULT_TRADING_DISPLAY_OPTIONS,
  type TradingDisplayOptions,
} from '../src/features/chart/engine/trading/tradingDisplayOptions';

/**
 * Characterization of the live position overlay: for each fixture, the exact paint
 * operations (styles, fonts, texts, extents, order) and every hit rectangle, circle
 * and id (including the `order:` prefixed ones) in both z-order passes.
 */

const entryLabelWidth = (rendered: RenderedOverlay) => rendered.hit.labels?.find((label) => label.level === 'entry')?.w;

for (const [name, frame] of Object.entries(scenarios)) {
  for (const pass of ['lines', 'labels'] as const) {
    test(`${name} / ${pass}`, () => {
      const { ops, hit } = renderFrames(pass, [frame]);
      const golden = GOLDEN[`${name} / ${pass}`];

      expect(describeOps(ops)).toBe(golden.ops);
      // The fixtures paint no reverse chip, so its hit list is the one entry the recorded hits lack.
      expect(hitData(hit)).toEqual({ ...JSON.parse(golden.hit), posReverses: [] });
      expect(hit.toPrice?.(viewport.priceToY(150))).toBeCloseTo(150, 9);
    });
  }
}

test('lines pass never records label hit state', () => {
  const { hit } = renderFrames('lines', [scenarios['buy position with SL and TP']]);

  expect(hit.labels).toEqual([]);
  expect(hit.posCloses).toEqual([]);
  expect(hit.slClears).toEqual([]);
});

test('a pane without size records only an empty label list and paints nothing', () => {
  const { ops, hit } = renderFrames('labels', [scenarios['buy position with SL and TP']], 0);

  expect(ops).toEqual([]);
  expect(hit).toEqual({ labels: [] });
});

test('the ⇄ chip follows the ✕ and the ▾, widening the row it sits on by one chip', () => {
  const displayOptions: TradingDisplayOptions = { ...DEFAULT_TRADING_DISPLAY_OPTIONS, reversePositionButton: true };
  const frame = { ...scenarios['partial close available and no P&L yet'], displayOptions };
  const { hit } = renderFrames('labels', [frame]);
  const chipOf = (chips: { id: string; x: number; y: number }[] | undefined, id: string) =>
    chips?.find((chip) => chip.id === id);

  const close = chipOf(hit.posCloses, 'pos-partial');
  const partial = chipOf(hit.posPartials, 'pos-partial');
  const reverse = chipOf(hit.posReverses, 'pos-partial');
  if (!close || !partial || !reverse) {
    throw new Error('the overlay painted no chips for the reversing position');
  }
  expect(partial.x - close.x).toBe(22);
  expect(reverse.x - partial.x).toBe(22);
  expect(reverse.y).toBe(close.y);

  const withoutReverse = entryLabelWidth(
    renderFrames('labels', [{ ...frame, displayOptions: { ...displayOptions, reversePositionButton: false } }]),
  );
  expect(entryLabelWidth(renderFrames('labels', [frame]))).toBe((withoutReverse ?? 0) + 22);
});

/** The vertical bracket connector: the grouped rows' one purely vertical stroke, wherever it sits. */
const bracketConnector = (ops: PaintOp[]) =>
  ops.filter((op) => op.kind === 'stroke' && op.minX === op.maxX && op.minY !== op.maxY);

test('hover-only controls draw the bracket connector for the hovered or dragged group alone', () => {
  const displayOptions: TradingDisplayOptions = { ...DEFAULT_TRADING_DISPLAY_OPTIONS, tradingControls: 'hover' };
  const frame = { ...scenarios['buy position with SL and TP'], displayOptions };

  const idle = renderFrames('labels', [{ ...frame, hoveredGroupId: null }]);
  const hovered = renderFrames('labels', [{ ...frame, hoveredGroupId: 'pos-buy' }]);
  const dragged = renderFrames('labels', [
    { ...frame, hoveredGroupId: null, drag: { kind: 'sl', id: 'pos-buy', price: 143 } },
  ]);

  expect(bracketConnector(idle.ops)).toEqual([]);
  expect(bracketConnector(hovered.ops)).toHaveLength(1);
  expect(bracketConnector(dragged.ops)).toHaveLength(1);
});

test('the vertical bracket connector follows the alignment of the rows it brackets', () => {
  const frame = scenarios['buy position with SL and TP'];
  const connectorX = (alignment: TradingDisplayOptions['alignment']) => {
    const displayOptions: TradingDisplayOptions = { ...DEFAULT_TRADING_DISPLAY_OPTIONS, alignment };
    const connectors = bracketConnector(renderFrames('labels', [{ ...frame, displayOptions }]).ops);

    expect(connectors).toHaveLength(1);
    return connectors[0].minX;
  };

  const leftX = connectorX('left');
  const centerX = connectorX('center');
  const rightX = connectorX('right');

  expect(leftX).toBeLessThan(centerX);
  expect(centerX).toBeLessThan(rightX);
  // Each aligned connector keeps the 12px axis inset from its own pane edge.
  expect(leftX).toBe(53.5);
  expect(rightX).toBe(629.5);
});

test('the P&L column keeps its widest amount until the position disappears', () => {
  const position = scenarios['buy position with SL and TP'].positions[0];
  const wide = { ...scenarios['buy position with SL and TP'], positions: [{ ...position, pnl: '+1000.00 USD' }] };
  const narrow = { ...scenarios['buy position with SL and TP'], positions: [{ ...position, pnl: '+1.00 USD' }] };
  const gone = { ...narrow, positions: [] };

  const widest = entryLabelWidth(renderFrames('labels', [wide]));
  const kept = entryLabelWidth(renderFrames('labels', [wide, narrow]));
  const forgotten = entryLabelWidth(renderFrames('labels', [wide, gone, narrow]));
  const fresh = entryLabelWidth(renderFrames('labels', [narrow]));

  expect(kept).toBe(widest);
  expect(forgotten).toBe(fresh);
  expect(fresh).toBeLessThan(widest ?? 0);
});

const STAGED_DIGITS = 2;

/** One staged buy unit at 150 bracketed by SL 145 and TP 160, all inside the fixture pane. */
const STAGED_BUY_WITH_EXITS: StagedOrderLevels = {
  side: 'buy',
  entry: 150,
  stopLoss: 145,
  takeProfit: 160,
  volume: '1',
  orderKindLabel: 'Limit',
};

const STAGED_BUY_WITHOUT_EXITS: StagedOrderLevels = {
  ...STAGED_BUY_WITH_EXITS,
  stopLoss: null,
  takeProfit: null,
};

/** Connector x per edge alignment: a 12px inset from the pane edge, on the half-pixel stroke grid. */
const BRACKET_CONNECTOR_X = { left: 53.5, right: 629.5 } as const;

/** Paints one pass of the staged-order overlay over the fixture pane and returns its paint ops. */
const renderStagedOverlay = (
  pass: 'lines' | 'labels',
  order: StagedOrderLevels,
  displayOptions?: TradingDisplayOptions,
): PaintOp[] => {
  const state: StagedOrderState = {
    order,
    digits: STAGED_DIGITS,
    displayOptions: displayOptions ?? DEFAULT_TRADING_DISPLAY_OPTIONS,
    hit: {},
  };
  const ops: PaintOp[] = [];
  const ctx = createRecordingCtx((op) => ops.push(op));

  createStagedOrderOverlay(state, pass).render(ctx, renderArgsFor(viewport));
  return ops;
};

test('a staged order brackets its rows on the labels pass only, even with hover-only controls', () => {
  const hoverOnly: TradingDisplayOptions = { ...DEFAULT_TRADING_DISPLAY_OPTIONS, tradingControls: 'hover' };

  expect(bracketConnector(renderStagedOverlay('lines', STAGED_BUY_WITH_EXITS))).toEqual([]);

  const connectors = bracketConnector(renderStagedOverlay('labels', STAGED_BUY_WITH_EXITS, hoverOnly));

  expect(connectors).toHaveLength(1);
  expect(connectors[0].minY).toBe(viewport.priceToY(160));
  expect(connectors[0].maxY).toBe(viewport.priceToY(145));
});

test('the staged bracket connector keeps the axis inset of the alignment it brackets', () => {
  const connectorsAt = (alignment: TradingDisplayOptions['alignment']) =>
    bracketConnector(
      renderStagedOverlay('labels', STAGED_BUY_WITH_EXITS, { ...DEFAULT_TRADING_DISPLAY_OPTIONS, alignment }),
    );

  const left = connectorsAt('left');
  const center = connectorsAt('center');
  const right = connectorsAt('right');

  expect(left).toHaveLength(1);
  expect(center).toHaveLength(1);
  expect(right).toHaveLength(1);
  expect(left[0].minX).toBe(BRACKET_CONNECTOR_X.left);
  expect(right[0].minX).toBe(BRACKET_CONNECTOR_X.right);
  expect(left[0].minX).toBeLessThan(center[0].minX);
  expect(center[0].minX).toBeLessThan(right[0].minX);
});

test('a staged order without exit levels paints no bracket connector', () => {
  expect(bracketConnector(renderStagedOverlay('labels', STAGED_BUY_WITHOUT_EXITS))).toEqual([]);
});
