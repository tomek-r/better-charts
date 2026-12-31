import type { IPrimitivePaneView, SeriesAttachedParameter, Time } from 'lightweight-charts';
import { palette } from '../../../../shared/theme/palette';
import { ChartSeriesPrimitive } from '../surface/chartSeriesPrimitive';
import { BarCountdownClock } from './barCountdownClock';
import type { BrokerTime } from '../brokerTime/brokerTime';
import type { QuoteSide } from '../quotes/drawnQuote';
import { priceTagHeight, quoteTagTops, type QuoteTagCentres } from '../quotes/tagStack';
import { axisTagTextColor, paintTag, tagLayout } from '../text/priceTag';
import { barCountdownDefaultOptions, type BarCountdownOptions, type BarCountdownState } from './barCountdownOptions';
import { DEFAULT_TIMEFRAME } from '../../../../shared/bridge/timeframes';
import { isTickBuiltInterval, rangeTicksOf, ticksPerBarOf } from '../../../../shared/bridge/chartIntervals';

/** The tag of an N-tick interval: the ticks the newest bar still needs, all of them once it is whole. */
function ticksLeftText(ticksPerBar: number, newestBarTicks: number | undefined): string {
  if (newestBarTicks === undefined) {
    return '';
  }
  const ticksNeeded = ticksPerBar - newestBarTicks;
  return String(ticksNeeded > 0 ? ticksNeeded : ticksPerBar);
}

/** The tag paints on the overlay axis canvas, so the library's own axis views stay empty. */
const NO_AXIS_VIEWS: readonly IPrimitivePaneView[] = [];

/** The tag of a range interval: the ticks of price the newest bar still needs to span, formatted as `<n>R`. */
export function rangeLeftText(
  rangeTicks: number,
  newestBarSpan: number | undefined,
  tickSize: number | undefined,
): string {
  if (newestBarSpan === undefined || tickSize === undefined) {
    return '';
  }
  if (!Number.isFinite(newestBarSpan) || !Number.isFinite(tickSize) || newestBarSpan < 0 || tickSize <= 0) {
    return '';
  }
  const currentTicks = Math.round(newestBarSpan / tickSize);
  const ticksLeft = Math.max(0, rangeTicks - currentTicks);
  return `${ticksLeft}R`;
}

/**
 * Counts the current bar down on the price axis, one whole tag height under the lowest drawn price
 * tag. The anchor named by `anchorSide` keeps its own price while the other tags stack around it.
 *
 * The tag is painted on the transparent overlay axis canvas laid over the library's price axis, so a
 * label that changes every second never invalidates the chart. It is drawn here rather than as a
 * library axis label because the library sizes a label to its text and the chart font is
 * proportional, so the tag changed width as the digits changed. The tag sits one whole tag height
 * under the lowest drawn price tag, which `PriceAxisTagsPrimitive` places from the same whole-pixel
 * stack, and its digits are drawn in fixed cells (see `tagLayout`).
 * The primitive owns no DOM node and runs no per-frame loop of its own.
 *
 * The library has no per-second animation hook, so the overlay repaints only when something asks it
 * to. The countdown therefore drives its own wake-up and asks for an overlay repaint when the broker
 * second turns over.
 */
export class BarCountdownPrimitive extends ChartSeriesPrimitive {
  private readonly clock: BarCountdownClock;
  private options: Partial<BarCountdownOptions>;
  private readonly state: BarCountdownState = {
    symbol: '',
    timeframe: DEFAULT_TIMEFRAME,
    connected: false,
    suspended: false,
    chartTypeBars: false,
  };
  /** Text the last chart update put on the axis; drives the repaint decision. */
  private shownText = '';
  /** The layout the last draw asked for, kept with the text and font it was laid out for. */
  private tagMemo: { readonly key: string; readonly layout: ReturnType<typeof tagLayout> } | null = null;
  /** Axis coordinate of the tag's centre, captured with `shownText`. */
  private shownY = NaN;
  private timer: number | undefined;
  private dueMs = 0;
  /** Repaints the overlay canvases the tag is drawn on; unset until the chart connects it. */
  private onRepaint?: () => void;
  /** Whether another axis tag is drawn, which decides if the library's ticks need repainting. */
  private hasOtherAxisTags?: () => boolean;

  constructor(brokerTime: BrokerTime, options: Partial<BarCountdownOptions> = {}) {
    super();
    this.clock = new BarCountdownClock(brokerTime);
    this.options = { ...options };
  }

  /** Routes the tag's repaints onto the overlay canvas, which says whether another axis tag is drawn. */
  setOverlayCallbacks(onRepaint: () => void, hasOtherAxisTags: () => boolean): void {
    this.onRepaint = onRepaint;
    this.hasOtherAxisTags = hasOtherAxisTags;
  }

  /** Mirror the owner's state in and reschedule the wake-up for the next change. */
  update(state: Readonly<BarCountdownState>): void {
    const next = this.state;
    next.symbol = state.symbol;
    next.timeframe = state.timeframe;
    next.barTimeSeconds = state.barTimeSeconds;
    next.anchorPrice = state.anchorPrice;
    next.askPrice = state.askPrice;
    next.lastPrice = state.lastPrice;
    next.anchorSide = state.anchorSide;
    next.connected = state.connected;
    next.suspended = state.suspended;
    next.newestBarTicks = state.newestBarTicks;
    next.newestBarSpan = state.newestBarSpan;
    next.tickSize = state.tickSize;
    next.chartTypeBars = state.chartTypeBars;
    // Quotes arrive far more often than the label changes; compare before
    // asking for a repaint.
    const wasVisible = this.shownText !== '';
    if (this.painted() !== this.shownText) {
      this.requestOverlayRepaint(wasVisible);
    }
    this.schedule();
  }

  applyOptions(options: Partial<BarCountdownOptions>): void {
    this.options = { ...this.options, ...options };
    this.requestOverlayRepaint(this.shownText !== '');
    // A hidden tag must not keep a timer awake, and one shown again resumes counting.
    this.schedule();
  }

  /** Whether the tag is drawn at all, which the Countdown setting sets. */
  shown(): boolean {
    return this.options.shown ?? barCountdownDefaultOptions.shown;
  }

  attached(params: SeriesAttachedParameter<Time>): void {
    super.attached(params);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.schedule();
  }

  detached(): void {
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.stopTimer();
    super.detached();
    this.shownText = '';
    this.onRepaint = undefined;
    this.hasOtherAxisTags = undefined;
  }

  priceAxisPaneViews(): readonly IPrimitivePaneView[] {
    return NO_AXIS_VIEWS;
  }

  /** Runs on every chart update, before the axis is painted; the overlay draws from this snapshot. */
  updateAllViews(): void {
    this.refreshPaneHeight();
    this.shownText = this.painted();
    this.shownY = this.coordinate();
  }

  /** Paints the countdown tag onto the overlay axis canvas, in its CSS-pixel space. */
  paintTo(context: CanvasRenderingContext2D, paneHeight: number): void {
    this.paneHeight = paneHeight;
    const text = this.painted();
    this.shownText = text;
    this.shownY = this.coordinate();
    if (text === '') {
      return;
    }
    const fontSize = this.labelFontSize();
    const font = this.labelFont();
    const layout = this.tagLayoutOf(text, font, fontSize);
    const height = priceTagHeight(fontSize);
    const backColor = this.options.backColor ?? palette.down;
    paintTag(context, {
      layout,
      width: layout.width,
      font,
      backColor,
      textColor: this.options.textColor ?? axisTagTextColor(backColor),
      top: Math.round(this.shownY - height / 2),
      height,
    });
  }

  /**
   * Asks the overlay to repaint the tag. A tag that disappears while no other axis tag is drawn also
   * asks the library for one repaint, so its own price-scale ticks come back over the space it left.
   */
  private requestOverlayRepaint(wasVisible: boolean): void {
    const onRepaint = this.onRepaint;
    if (onRepaint === undefined) {
      this.requestUpdate?.();
      return;
    }
    onRepaint();
    const otherTags = this.hasOtherAxisTags?.() ?? false;
    if (wasVisible && this.painted() === '' && !otherTags) {
      this.requestUpdate?.();
    }
  }

  /**
   * The layout of `text` in `font` at `fontSize`, measured only when the text or the font changed: the axis repaints
   * on every quote while the digits' fixed cells stay the same width, so a paint of the same second costs no measure.
   */
  private tagLayoutOf(text: string, font: string, fontSize: number): ReturnType<typeof tagLayout> {
    const key = `${text}\0${font}\0${fontSize}`;
    const memo = this.tagMemo;
    if (memo !== null && memo.key === key) {
      return memo.layout;
    }
    const layout = tagLayout(text, font, fontSize);
    this.tagMemo = { key, layout };
    return layout;
  }

  /**
   * Whether the tag counts down a time, which needs the wake-up timer: a chart type's bar closes on the move that
   * draws it, an N-tick bar on its ticks and a range bar on the ticks of price it spans, so none of them has a
   * moment on the clock to count down to. Tick counts and price spans change only with a bar update, which already
   * repaints.
   */
  private countsDown(): boolean {
    return this.tagLive() && !isTickBuiltInterval(this.state.timeframe);
  }

  /** Connected, unsuspended and drawing its own bars: what any tag needs before it says anything. */
  private tagLive(): boolean {
    const { connected, suspended, chartTypeBars } = this.state;
    return connected && !suspended && !chartTypeBars;
  }

  /** Countdown text for the current broker second, ignoring visibility. */
  private tagText(): string {
    const { symbol, barTimeSeconds, timeframe, newestBarTicks, newestBarSpan, tickSize } = this.state;
    const ticksPerBar = ticksPerBarOf(timeframe);
    if (ticksPerBar !== undefined) {
      return this.tagLive() ? ticksLeftText(ticksPerBar, newestBarTicks) : '';
    }
    const rangeTicks = rangeTicksOf(timeframe);
    if (rangeTicks !== undefined) {
      return this.tagLive() ? rangeLeftText(rangeTicks, newestBarSpan, tickSize) : '';
    }
    return this.countsDown() ? this.clock.text(symbol, barTimeSeconds, timeframe) : '';
  }

  /** Centre of the tag's box, one whole box under the lowest drawn price tag. */
  private coordinate(): number {
    const height = priceTagHeight(this.labelFontSize());
    return quoteTagTops(this.tagCentres(), height).countdown + height / 2;
  }

  /**
   * Axis coordinates of the quote's three prices, the same centres the price tags take their tops
   * from, so the countdown lands exactly under the lowest drawn price tag.
   */
  private tagCentres(): QuoteTagCentres {
    const { askPrice, anchorPrice, lastPrice } = this.state;
    return {
      askY: this.coordinateOf(askPrice),
      bidY: this.coordinateOf(anchorPrice),
      lastY: this.coordinateOf(lastPrice),
      anchorSide: this.anchorSide(),
      paneHeight: this.paneHeight,
    };
  }

  /** Which price tag keeps its own price; the Bid until the owner says the last price. */
  private anchorSide(): QuoteSide {
    return this.state.anchorSide ?? 'bid';
  }

  /** Axis coordinate of a price, null while the price is missing or no series is attached. */
  private coordinateOf(price: number | undefined): number | null {
    const series = this.series;
    return price === undefined || series === null ? null : series.priceToCoordinate(price);
  }

  private visible(): boolean {
    const y = this.coordinate();
    return this.tagText() !== '' && Number.isFinite(y) && y >= 0 && y <= this.paneHeight;
  }

  /** Text the axis shows right now: empty while the label is hidden or the setting draws none. */
  private painted(): string {
    return this.shown() && this.visible() ? this.tagText() : '';
  }

  /**
   * Schedule one wake-up for the moment the label next changes, counted from the
   * broker clock. A repeating interval instead starts at an arbitrary phase and
   * accumulates its own lateness, so the label drifts away from MT5's clock and
   * eventually skips a second.
   */
  private schedule(): void {
    const { symbol, barTimeSeconds, timeframe } = this.state;
    if (!this.requestUpdate || !this.shown() || !this.countsDown() || document.hidden) {
      this.stopTimer();
      return;
    }
    const delay = this.clock.nextTickDelayMs(symbol, barTimeSeconds, timeframe);
    if (delay === null) {
      this.stopTimer();
      return;
    }
    const due = performance.now() + delay;
    // Quotes and candle updates arrive far faster than seconds; keep the timer
    // already scheduled unless the label now changes earlier than it will.
    if (this.timer !== undefined && due >= this.dueMs) {
      return;
    }
    this.stopTimer();
    this.dueMs = due;
    this.timer = window.setTimeout(this.tick, delay);
  }

  private stopTimer(): void {
    if (this.timer !== undefined) {
      window.clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.dueMs = 0;
  }

  private readonly tick = (): void => {
    this.timer = undefined;
    this.dueMs = 0;
    const wasVisible = this.shownText !== '';
    if (this.painted() !== this.shownText) {
      this.requestOverlayRepaint(wasVisible);
    }
    this.schedule();
  };

  /** Background tabs throttle timers to seconds or minutes; resync on return. */
  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.stopTimer();
      return;
    }
    this.tick();
  };
}
