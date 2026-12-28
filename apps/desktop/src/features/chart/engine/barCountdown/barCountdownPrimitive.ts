import type { IPrimitivePaneRenderer, IPrimitivePaneView, SeriesAttachedParameter, Time } from 'lightweight-charts';
import { palette } from '../../../../shared/theme/palette';
import { ChartSeriesPrimitive } from '../surface/chartSeriesPrimitive';
import type { RenderTarget } from '../surface/drawTarget';
import { BarCountdownClock } from './barCountdownClock';
import type { BrokerTime } from '../brokerTime/brokerTime';
import { priceTagHeight, tagStackTops } from '../quotes/tagStack';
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
 * Counts the current bar down on the price axis, under the Bid label.
 *
 * A series primitive whose only view paints on the price-axis canvas. It is
 * drawn here rather than as a library axis label because the library sizes a
 * label to its text and the chart font is proportional, so the tag changed width
 * as the digits changed. The tag sits one whole tag height under the Bid tag,
 * which is placed by `PriceAxisTagsPrimitive` with the same spacing helpers, and
 * its digits are drawn in fixed cells (see `tagLayout`).
 * The primitive owns no DOM node and runs no per-frame loop of its own.
 *
 * The library has no per-second animation hook, so a label only repaints when
 * something invalidates the chart. The countdown therefore drives its own
 * wake-up and calls `requestUpdate` when the broker second turns over, which is
 * the supported way to repaint content whose source is wall-clock time.
 */
export class BarCountdownPrimitive extends ChartSeriesPrimitive {
  private readonly clock: BarCountdownClock;
  private readonly axisViews: readonly IPrimitivePaneView[];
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

  constructor(brokerTime: BrokerTime, options: Partial<BarCountdownOptions> = {}) {
    super();
    this.clock = new BarCountdownClock(brokerTime);
    this.options = { ...options };
    // The view list is stable: the library caches views by array identity. The
    // renderer is null while the tag is hidden, so a hidden tag costs nothing.
    const renderer: IPrimitivePaneRenderer = { draw: (target) => this.draw(target) };
    this.axisViews = [{ zOrder: () => 'top', renderer: () => (this.shownText === '' ? null : renderer) }];
  }

  /** Mirror the owner's state in and reschedule the wake-up for the next change. */
  update(state: Readonly<BarCountdownState>): void {
    const next = this.state;
    next.symbol = state.symbol;
    next.timeframe = state.timeframe;
    next.barTimeSeconds = state.barTimeSeconds;
    next.anchorPrice = state.anchorPrice;
    next.askPrice = state.askPrice;
    next.connected = state.connected;
    next.suspended = state.suspended;
    next.newestBarTicks = state.newestBarTicks;
    next.newestBarSpan = state.newestBarSpan;
    next.tickSize = state.tickSize;
    next.chartTypeBars = state.chartTypeBars;
    // Quotes arrive far more often than the label changes; compare before
    // asking the chart for a frame.
    if (this.painted() !== this.shownText) {
      this.requestUpdate?.();
    }
    this.schedule();
  }

  applyOptions(options: Partial<BarCountdownOptions>): void {
    this.options = { ...this.options, ...options };
    this.requestUpdate?.();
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
  }

  priceAxisPaneViews(): readonly IPrimitivePaneView[] {
    return this.axisViews;
  }

  /** Runs on every chart update, before the axis is painted; the draw reads this snapshot. */
  updateAllViews(): void {
    this.refreshPaneHeight();
    this.shownText = this.painted();
    this.shownY = this.coordinate();
  }

  /** Box and fixed-cell digits, in the axis canvas' own coordinates. */
  private draw(target: RenderTarget): void {
    const text = this.shownText;
    const fontSize = this.labelFontSize();
    const font = this.labelFont();
    const layout = this.tagLayoutOf(text, font, fontSize);
    const height = priceTagHeight(fontSize);
    const top = Math.round(this.shownY - height / 2);
    const backColor = this.options.backColor ?? palette.down;
    target.useMediaCoordinateSpace(({ context }) => {
      paintTag(context, {
        layout,
        width: layout.width,
        font,
        backColor,
        textColor: this.options.textColor ?? axisTagTextColor(backColor),
        top,
        height,
      });
    });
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

  /** Anchor price to axis coordinate, below which the label is placed. */
  private coordinate(): number {
    if (this.series === null) {
      return NaN;
    }
    // Starts exactly where the Bid tag ends, wherever the Bid/Ask tags put it:
    // both primitives take their tops from the same whole-pixel stack.
    const { askPrice, anchorPrice } = this.state;
    const height = priceTagHeight(this.labelFontSize());
    const askY = askPrice === undefined ? null : this.series.priceToCoordinate(askPrice);
    const bidY = anchorPrice === undefined ? null : this.series.priceToCoordinate(anchorPrice);
    return tagStackTops(askY, bidY, height).countdown + height / 2;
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
    if (this.painted() !== this.shownText) {
      this.requestUpdate?.();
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
