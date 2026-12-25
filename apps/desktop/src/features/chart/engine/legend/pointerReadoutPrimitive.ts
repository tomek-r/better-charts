import type { IPrimitivePaneRenderer, IPrimitivePaneView } from 'lightweight-charts';
import { palette } from '../../../../shared/theme/palette';
import { createChartTimeFormat, type ChartTimeFormat } from '../../timeZone/chartTimeFormat';
import { EXCHANGE_TIME_ZONE } from '../../timeZone/chartTimeZones';
import { ChartSeriesPrimitive } from '../surface/chartSeriesPrimitive';
import { priceTagHeight } from '../quotes/tagStack';
import { measureTextWidth } from '../text/textMeasure';
import {
  createDrawTarget,
  PANE_ABOVE_TRADING_OVERLAYS,
  PRICE_AXIS_ABOVE_TRADING_OVERLAYS,
  TIME_AXIS_ABOVE_TRADING_OVERLAYS,
  type RenderTarget,
} from '../surface/drawTarget';
import type { RenderViewport } from '../surface/overlayRenderer';
import type { ChartDrawLayer, ChartDrawTarget } from '../tools/toolContract';
import type { CrosshairPoint } from './crosshairLines';

/**
 * Pointer price/time labels shown for every tool, plus the tools' layer above the trading overlays and the
 * synced crosshair's layer.
 *
 * The library's own crosshair is off on this chart (`CrosshairMode.Hidden`):
 * its price label fills the price axis and its time label prints the axis tick
 * formatter's text, neither of which is the shape this chart wants, and the
 * overlay stack below the pointer is ours anyway. Both labels are therefore
 * painted here, from the same coordinates the chart uses. The labels follow the
 * user's own pointer while it rests on the pane and the point the caller supplies
 * while it is away: another chart's synced crosshair, whose y may be null to leave
 * out the price label. The pane runs the tools' and synced lines'
 * above-trading-overlays layer (`drawToolLayer`, e.g. the crosshair lines) with
 * or without a pointer, so a tool's own content stays painted after the pointer
 * leaves; the axis canvases run that layer only while a pointer position exists
 * and then get the labels over it. Nothing pointer-related is painted in the pane
 * itself except that layer (owner decision):
 *
 *  - the time label is centred on the pointer x ON the time axis, as tall as the
 *    axis canvas, covering the tick labels under it while hovering, with the app
 *    accent as its top edge;
 *  - the price label is a box ON the price axis at the pointer y, as wide as the
 *    axis canvas and as tall as the Bid/Ask tags, with the app accent as its left
 *    edge. It is drawn after every other price-axis tag (this primitive is
 *    attached last, all views are `top`), so it covers the Bid/Ask/countdown and
 *    SL/TP tags. It takes the current axis width and never feeds the axis width
 *    hold logic.
 *
 * The time and price values are resolved at DRAW time from the pointer's pixel
 * position, so a scroll or zoom under a resting pointer updates the labels
 * with the data instead of leaving a stale readout behind.
 *
 * The time text comes from the chart's chosen time format (`setTimeFormat`),
 * the same object the time axis labels its ticks with, so the two can never
 * disagree about which zone a bar is shown in. It is broker time by default,
 * as the axis is.
 */

/** Colours come from the shared palette — a canvas renderer cannot read CSS variables. */
const LABEL_BACKGROUND = palette.border;
const LABEL_TEXT_COLOR = palette.text;
const LABEL_ACCENT_COLOR = palette.accent;
const LABEL_FONT_WEIGHT = 400;
/** Text padding inside a label box, the time box's minimum width, the accent bar width. */
const LABEL_PADDING = 8;
const MIN_LABEL_WIDTH = 54;
const ACCENT_WIDTH = 2;

interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Size of the axis canvas a label is laid out on (CSS px). */
interface AxisRect {
  width: number;
  height: number;
}

/** Everything the dev-only test hook reports about one pointer position. */
export interface PointerReadout {
  x: number;
  /** Pane y of the shown point; null while the synced point names only a vertical line. */
  y: number | null;
  timeSeconds: number | null;
  timeLabel: string | null;
  timeLabelBox: LabelBox | null;
  price: number | null;
  priceLabel: string | null;
  priceLabelBox: LabelBox | null;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * The price label: flush with the price axis' left edge, vertically centred on the
 * pointer, clamped inside the axis. It never exceeds the axis width — the axis is
 * sized by the tags, not by the pointer — so a narrow axis squeezes the box.
 */
function priceLabelBox(y: number, axis: AxisRect, fontSize: number): LabelBox {
  const height = priceTagHeight(fontSize);
  return {
    x: 0,
    // Whole-pixel top, as the Bid/Ask tags round theirs: no blurred edge row.
    y: clamp(Math.round(y - height / 2), 0, axis.height - height),
    width: axis.width,
    height,
  };
}

/** The time label: centred on pointer x, filling the time axis' full height, clamped inside the pane's span. */
function timeLabelBox(text: string, x: number, paneWidth: number, axisHeight: number, font: string): LabelBox {
  const width = Math.max(MIN_LABEL_WIDTH, Math.ceil(measureTextWidth(text, font)) + LABEL_PADDING * 2);
  return {
    x: clamp(x - width / 2, 0, paneWidth - width),
    y: 0,
    width,
    height: axisHeight,
  };
}

export class PointerReadoutPrimitive extends ChartSeriesPrimitive {
  /** The user's own pointer position in pane CSS px; null while it is away. */
  private ownPoint: { x: number; y: number } | null = null;
  /** The chart's zone, shared with the time axis; broker time until the controller hands another. */
  private timeFormat: ChartTimeFormat = createChartTimeFormat(EXCHANGE_TIME_ZONE, null);
  private readonly pane: readonly IPrimitivePaneView[];
  private readonly timeAxis: readonly IPrimitivePaneView[];
  private readonly priceAxis: readonly IPrimitivePaneView[];

  /**
   * @param viewport the pane geometry handed to the tools.
   * @param drawToolLayer paints the tools' and synced lines' above-trading-overlays layer under the labels.
   * @param syncedPoint the point to show while the own pointer is away, or null while there is none.
   */
  constructor(
    private readonly viewport: () => RenderViewport,
    private readonly drawToolLayer: (target: ChartDrawTarget) => void,
    private readonly syncedPoint: () => CrosshairPoint | null,
  ) {
    super();
    // One renderer per canvas; the views are stable references, so the hidden axis state costs nothing.
    this.pane = [this.view({ draw: (target) => this.drawPane(target) })];
    this.timeAxis = [this.pointerView({ draw: (target) => this.drawTimeAxis(target) })];
    this.priceAxis = [this.pointerView({ draw: (target) => this.drawPriceAxis(target) })];
  }

  private view(renderer: IPrimitivePaneRenderer): IPrimitivePaneView {
    return { zOrder: () => 'top', renderer: () => renderer };
  }

  /** Axis passes paint only while a shown point exists, so no readout label lingers without one. */
  private pointerView(renderer: IPrimitivePaneRenderer): IPrimitivePaneView {
    return { zOrder: () => 'top', renderer: () => (this.shownPoint() === null ? null : renderer) };
  }

  /** The chart's zone: the controller hands the very format object the time axis labels its ticks with. */
  setTimeFormat(format: ChartTimeFormat): void {
    this.timeFormat = format;
    this.requestUpdate?.();
  }

  /** Follow the pointer (pane CSS px); true when the position changed. Cheap to call per pointermove. */
  move(x: number, y: number): boolean {
    const point = this.ownPoint;
    if (point !== null && point.x === x && point.y === y) {
      return false;
    }
    this.ownPoint = { x, y };
    this.requestUpdate?.();
    return true;
  }

  /** Drops the own readouts; true when there was a position to drop. */
  hide(): boolean {
    if (this.ownPoint === null) {
      return false;
    }
    this.ownPoint = null;
    this.requestUpdate?.();
    return true;
  }

  /** Repaints the labels for a point shown without the own pointer, such as a synced crosshair. */
  refreshLabels(): void {
    this.requestUpdate?.();
  }

  /** Whether the user's own pointer rests on the pane. */
  ownPointerOnPane(): boolean {
    return this.ownPoint !== null;
  }

  /** The own pointer's time and price, or null while it is away or rests where the chart has no time. */
  ownPointerPosition(): { timeSeconds: number; price: number | null } | null {
    const point = this.ownPoint;
    if (point === null) {
      return null;
    }
    const time = this.timeAt(point.x);
    if (time === null) {
      return null;
    }
    return { timeSeconds: time.seconds, price: this.priceAt(point.y)?.price ?? null };
  }

  detached(): void {
    super.detached();
    this.ownPoint = null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.pane;
  }

  timeAxisPaneViews(): readonly IPrimitivePaneView[] {
    return this.timeAxis;
  }

  priceAxisPaneViews(): readonly IPrimitivePaneView[] {
    return this.priceAxis;
  }

  /** Test-hook surface: the labels and boxes for the shown point. */
  readout(): PointerReadout | null {
    const point = this.shownPoint();
    const chart = this.chart;
    if (point === null || chart === null) {
      return null;
    }
    const paneWidth = chart.timeScale().width();
    const priceAxis = { width: chart.priceScale('right').width(), height: chart.panes()[0]?.getHeight() ?? 0 };
    const font = this.labelFont(LABEL_FONT_WEIGHT);
    const fontSize = this.labelFontSize();
    const y = point.y;
    const time = this.timeAt(point.x);
    const price = y === null ? null : this.priceAt(y);
    return {
      x: point.x,
      y,
      timeSeconds: time?.seconds ?? null,
      timeLabel: time?.text ?? null,
      timeLabelBox:
        time === null ? null : timeLabelBox(time.text, point.x, paneWidth, chart.timeScale().height(), font),
      price: price?.price ?? null,
      priceLabel: price?.text ?? null,
      priceLabelBox: price === null || y === null ? null : priceLabelBox(y, priceAxis, fontSize),
    };
  }

  /** The pane only gets the tools' and synced lines' layer: the readouts live on the axes. */
  private drawPane(target: RenderTarget): void {
    this.paintTopLayer(target, PANE_ABOVE_TRADING_OVERLAYS);
  }

  /** Hands the layer one canvas of its above-trading-overlays pass. */
  private paintTopLayer(target: RenderTarget, layer: ChartDrawLayer): void {
    target.useMediaCoordinateSpace(({ context }) => {
      context.save();
      this.drawToolLayer(createDrawTarget(target, context, this.viewport(), layer));
      context.restore();
    });
  }

  private drawTimeAxis(target: RenderTarget): void {
    this.paintTopLayer(target, TIME_AXIS_ABOVE_TRADING_OVERLAYS);
    const point = this.shownPoint();
    const time = point === null ? null : this.timeAt(point.x);
    const chart = this.chart;
    if (point === null || time === null || chart === null) {
      return;
    }
    const paneWidth = chart.timeScale().width();
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const font = this.labelFont(LABEL_FONT_WEIGHT);
      const box = timeLabelBox(time.text, point.x, paneWidth, mediaSize.height, font);
      context.save();
      this.drawLabel(context, box, time.text, font, 'top');
      context.restore();
    });
  }

  private drawPriceAxis(target: RenderTarget): void {
    this.paintTopLayer(target, PRICE_AXIS_ABOVE_TRADING_OVERLAYS);
    const point = this.shownPoint();
    const y = point?.y ?? null;
    const price = y === null ? null : this.priceAt(y);
    if (y === null || price === null) {
      return;
    }
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const font = this.labelFont(LABEL_FONT_WEIGHT);
      const box = priceLabelBox(y, mediaSize, this.labelFontSize());
      context.save();
      this.drawLabel(context, box, price.text, font, 'left');
      context.restore();
    });
  }

  /** Opaque badge with an accent edge: left for price, top for date/time. */
  private drawLabel(
    context: CanvasRenderingContext2D,
    box: LabelBox,
    text: string,
    font: string,
    accent: 'left' | 'top',
  ): void {
    context.fillStyle = LABEL_BACKGROUND;
    context.fillRect(box.x, box.y, box.width, box.height);
    context.fillStyle = LABEL_ACCENT_COLOR;
    if (accent === 'left') {
      context.fillRect(box.x, box.y, ACCENT_WIDTH, box.height);
    } else {
      context.fillRect(box.x, box.y, box.width, ACCENT_WIDTH);
    }
    context.font = font;
    context.fillStyle = LABEL_TEXT_COLOR;
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    const inset = LABEL_PADDING + (accent === 'left' ? ACCENT_WIDTH : 0);
    // maxWidth squeezes the text instead of overflowing when the box was capped to a narrow axis.
    context.fillText(text, box.x + inset, box.y + box.height / 2, Math.max(1, box.width - inset - 2));
  }

  /** The point the labels and lines show: the own pointer's, or the caller's while it is away. */
  private shownPoint(): CrosshairPoint | null {
    return this.ownPoint ?? this.syncedPoint();
  }

  private timeAt(x: number): { seconds: number; text: string } | null {
    const time = this.chart?.timeScale().coordinateToTime(x) ?? null;
    if (typeof time !== 'number') {
      return null;
    }
    return { seconds: time, text: this.timeFormat.pointerLabel(time) };
  }

  private priceAt(y: number): { price: number; text: string } | null {
    const series = this.series;
    if (series === null) {
      return null;
    }
    const price = series.coordinateToPrice(y);
    if (price === null || !Number.isFinite(price)) {
      return null;
    }
    const formatter = series.priceFormatter();
    return { price, text: formatter === undefined ? String(price) : formatter.format(price) };
  }
}
