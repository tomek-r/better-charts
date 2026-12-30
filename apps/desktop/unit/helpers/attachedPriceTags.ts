import type { SeriesAttachedParameter, Time } from 'lightweight-charts';

/** The axis width the fake chart holds, wide enough that no quote tick widens it. */
const SETTLED_AXIS_WIDTH = 60;
/** Pane height the fake chart reports, in CSS pixels. */
export const PANE_HEIGHT = 400;
/** Font size the fake chart reports, which sets the height of every axis tag. */
export const FONT_SIZE = 11;
const FONT_FAMILY = 'sans-serif';
/** Digits the fake price formatter writes until the caller names its own. */
const DEFAULT_PRICE_DIGITS = 4;

/** A price-axis primitive the fake chart can attach: the price tags and the countdown both attach this way. */
export interface AttachablePriceAxisPrimitive {
  attached(params: SeriesAttachedParameter<Time>): void;
}

export interface FakeChartOptions {
  /** Called whenever the primitive asks the library for a full chart repaint. */
  readonly onRequestUpdate?: () => void;
  /** Digits the fake price formatter writes, which set the width of the tag boxes. */
  readonly priceDigits?: number;
}

/**
 * Attaches a price-axis primitive to a fake chart whose price axis starts at the settled width, and
 * counts the full chart repaints it asks for. The chart's coordinate of a price is the price itself,
 * so a price above another is drawn above it.
 */
export function attachPriceTags(primitive: AttachablePriceAxisPrimitive, options: FakeChartOptions = {}): void {
  const priceScale = {
    options: () => ({ minimumWidth: SETTLED_AXIS_WIDTH }),
    applyOptions: () => undefined,
    width: () => SETTLED_AXIS_WIDTH,
  };
  const digits = options.priceDigits ?? DEFAULT_PRICE_DIGITS;
  const series = {
    priceScale: () => priceScale,
    priceFormatter: () => ({ format: (price: number) => price.toFixed(digits) }),
    priceToCoordinate: (price: number) => price,
  };
  const pane = { getSeries: () => [series], getHeight: () => PANE_HEIGHT };
  const chart = {
    panes: () => [pane],
    options: () => ({ layout: { fontSize: FONT_SIZE, fontFamily: FONT_FAMILY } }),
  };
  const params = { chart, series, requestUpdate: options.onRequestUpdate ?? (() => undefined) };
  primitive.attached(params as unknown as SeriesAttachedParameter<Time>);
}
