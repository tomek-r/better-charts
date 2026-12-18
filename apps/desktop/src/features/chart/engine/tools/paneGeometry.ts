import { PRICE_PANE, type DrawingPaneId } from '../drawings/drawingPaneStore';
import type { RenderViewport } from '../surface/overlayRenderer';
import type { ChartToolGeometry } from './toolContract';

/**
 * The box and the value scale of one indicator's own pane. Its y is pane-local: nought is the pane's first
 * row, so a value the pane's indicator plots reads through the same scale the pane's own axis writes.
 */
export interface OwnPaneGeometry {
  /** Host y of the pane's first row: the offset a host pointer y takes to become pane-local. */
  top(): number;
  height(): number;
  /** The decimals the pane's values read with. */
  digits: number;
  /** Pane y of a value, NaN while the scale has no range. Display-only, like the price pane's own. */
  priceToY(value: number): number;
  /** Value under a pane y, NaN while the scale has no range. Display-only, like the price pane's own. */
  yToPrice(y: number): number;
}

/** The chart's indicator panes, as the pane-scoped geometry asks about them. */
export interface IndicatorPanes {
  /** The indicator whose own pane lies under a host y, or null when the price pane does. */
  paneIdAt(hostY: number): string | null;
  /** That pane's scale, or undefined while the pane is not on the chart. */
  geometryOf(paneId: string): OwnPaneGeometry | undefined;
}

/**
 * A pane that is not on the chart: no top, no height and no scale. A tool still asking about a removed
 * indicator's pane reads NaNs of its own instead of the price pane's values through a foreign y.
 */
const ABSENT_PANE: OwnPaneGeometry = {
  top: () => 0,
  height: () => 0,
  digits: 0,
  priceToY: () => Number.NaN,
  yToPrice: () => Number.NaN,
};

/** Either scale a tool reads a value or a y through: the price pane's, or an own pane's. */
type ValueScale = Pick<ChartToolGeometry, 'priceToY' | 'yToPrice'>;

/**
 * The geometry one tool call sees: the price pane's, or an indicator's own pane for the duration of a
 * `within` scope. A tool asks for the scale of the pane it is working on without knowing which pane that
 * is; the set opens the scope around each pointer call and each own-pane paint, and closes it again, so the
 * answer outside every scope is the price pane's.
 */
export class PaneScopedGeometry implements ChartToolGeometry {
  private paneId: DrawingPaneId = PRICE_PANE;

  constructor(
    private readonly price: ChartToolGeometry,
    private readonly panes: IndicatorPanes | undefined,
  ) {}

  /**
   * Present only while the price geometry places a fractional slot: tools tell a chart that cannot place one
   * by the member's absence, so this member exists here exactly when it exists there.
   */
  get fractionalSlotAt(): ((x: number) => number | null) | undefined {
    if (this.price.fractionalSlotAt === undefined) {
      return undefined;
    }
    return (x) => this.price.fractionalSlotAt?.(x) ?? null;
  }

  /** Runs `run` answering for that pane, then restores the pane it replaced; calls nest. */
  within<Result>(paneId: DrawingPaneId, run: () => Result): Result {
    const previous = this.paneId;
    this.paneId = paneId;
    try {
      return run();
    } finally {
      this.paneId = previous;
    }
  }

  /** The pane the calls in progress answer for: the price pane outside any `within` scope. */
  currentPane(): DrawingPaneId {
    return this.paneId;
  }

  /** Host y of the current pane's first row: nought on the price pane and on a pane that is not on the chart. */
  top(): number {
    return this.ownPane()?.top() ?? 0;
  }

  /** The decimals the values of the indicator pane this call runs on read with; undefined on the price pane. */
  ownDigits(): number | undefined {
    return this.ownPane()?.digits;
  }

  /**
   * The current pane's box on the price pane's shared x. The price pane answers the price viewport as it is;
   * an own pane keeps the shared x and takes its own height, its price range, with the minimum at the bottom
   * and the maximum at the top, and its own scale. A pane that is not on the chart answers no height and
   * NaNs, so nothing painted there can land at the price pane's values.
   */
  viewport(): RenderViewport {
    const price = this.price.viewport();
    const pane = this.ownPane();
    if (pane === undefined) {
      return price;
    }
    const height = pane.height();
    return {
      ...price,
      chartRect: { ...price.chartRect, height },
      priceRange: { min: pane.yToPrice(height), max: pane.yToPrice(0) },
      priceToY: (value) => pane.priceToY(value),
      yToPrice: (y) => pane.yToPrice(y),
    };
  }

  timeToX(timeMs: number): number {
    return this.price.timeToX(timeMs);
  }

  priceToY(value: number): number {
    return this.scale().priceToY(value);
  }

  yToPrice(y: number): number {
    return this.scale().yToPrice(y);
  }

  slotAt(x: number): number | null {
    return this.price.slotAt(x);
  }

  /** The own pane the answers come from: undefined on the price pane, a NaN scale while it is off the chart. */
  private ownPane(): OwnPaneGeometry | undefined {
    if (this.paneId === PRICE_PANE) {
      return undefined;
    }
    return this.panes?.geometryOf(this.paneId) ?? ABSENT_PANE;
  }

  private scale(): ValueScale {
    return this.ownPane() ?? this.price;
  }
}
