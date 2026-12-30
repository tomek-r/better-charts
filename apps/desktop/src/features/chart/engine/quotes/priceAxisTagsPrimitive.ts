import type {
  IPriceScaleApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  SeriesAttachedParameter,
  Time,
} from 'lightweight-charts';
import { ChartSeriesPrimitive } from '../surface/chartSeriesPrimitive';
import { defaultChartScalesAppearance } from '../surface/chartScalesAppearance';
import { axisTagTextColor, paintTag, tagLayout, type TagLayout } from '../text/priceTag';
import type { QuoteSide } from './drawnQuote';
import { priceTagHeight, quoteTagTops, type QuoteTagCentres } from './tagStack';

/**
 * The price-axis tags the quote draws: the Ask, the Bid and the Last Price, and the chart's symbol
 * name under them. The Bid and ask setting can hide the Ask and Bid tags while the Last Price keeps
 * its own.
 *
 * The tags are painted on the transparent overlay axis canvas laid over the library's price axis,
 * so a quote tick or a repositioned tag never invalidates the chart. A price line cannot own them:
 * the library's label alignment splits its labels around the series' last price and pushes
 * overlapping ones apart, and that price alternates between the Bid and the Ask tick, so with a
 * spread inside one label height the pair is restacked on every tick and jumps. A second,
 * label-only price line cannot be used either, because a price line's axis label always prints its
 * own price: shifting one far enough to separate the tags would print a price the market never
 * traded.
 *
 * So the tags are drawn here in the library's label style, spaced by the prices themselves so every
 * one stays readable, and only ever moving with the scale. The symbol name rides in the same stack,
 * so it can never cover a quote tag whichever price the market trades at.
 */

export interface PriceAxisTagsState {
  ask?: number;
  bid?: number;
  /** The Last Price while its tag is drawn. */
  last?: number;
  /** Which tag the countdown sits under; the Bid until the owner says the last price. */
  countdownUnder?: QuoteSide;
  /** Whether the Bid and Ask tags are hidden; their prices are still handed in. */
  pairHidden?: boolean;
}

/** The tags this primitive paints, in the order `quoteTagTops` places them. */
const TAG_SIDES = ['ask', 'bid', 'last', 'symbol'] as const;

type TagSide = (typeof TAG_SIDES)[number];

/**
 * The tags are painted here, not by the library, because the library sizes a
 * label to its text and the chart font is proportional: the box breathed as the
 * digits changed, and its stack neighbour (the countdown) looked dynamic. The
 * digits are drawn in fixed cells (see `priceTag`), so the width depends
 * only on the number of characters.
 */
interface TagTexts {
  key: string;
  font: string;
  layouts: Readonly<Record<TagSide, TagLayout>>;
  /** Box width the price tags share: the same digits count, and a price that gains one widens them all. */
  priceWidth: number;
  /** Width of the widest box drawn, which the price axis has to be at least as wide as. */
  widestWidth: number;
}

export interface PriceAxisTagsOptions {
  askColor: string;
  bidColor: string;
  lastColor: string;
  /** Whether the chart's symbol is drawn as a tag under the countdown, which the Symbol name label sets. */
  symbolNameLabel: boolean;
}

/** The tags a chart draws until the Bid and ask setting names other colours. */
function defaultTagOptions(): PriceAxisTagsOptions {
  const scales = defaultChartScalesAppearance();
  return {
    askColor: scales.bidAsk.ask,
    bidColor: scales.bidAsk.bid,
    lastColor: scales.lastPrice.color,
    symbolNameLabel: scales.symbolNameLabel,
  };
}

/**
 * The quote's price-axis tags — the Ask, the Bid, the Last Price and the symbol name — painted on
 * the overlay axis canvas, from the tops the countdown shares.
 */
export class PriceAxisTagsPrimitive extends ChartSeriesPrimitive {
  private readonly axisViews: readonly IPrimitivePaneView[];
  /** Axis coordinate of each tag's centre captured by `updateAllViews`; NaN while hidden. */
  private readonly shownY: Record<TagSide, number> = { ask: NaN, bid: NaN, last: NaN, symbol: NaN };
  private options: PriceAxisTagsOptions;
  private readonly state: PriceAxisTagsState = {};
  /** The chart's symbol, drawn as a tag only while the Symbol name label setting draws it. */
  private symbol = '';
  /** Pending post-paint width read, so a burst of quotes schedules one. */
  private widthFrame = 0;
  /**
   * Called on every price-axis paint, which redraws the tags on the overlay axis canvas from the same
   * coordinates. Unset until the chart connects it, and while detached.
   */
  private onChartPaint?: () => void;
  /** The axis width the chart was configured with, restored on a symbol change. */
  private configuredMinimumWidth = 0;
  /** Widest axis width needed so far; never lowered while this series is shown. */
  private heldAxisWidth = 0;
  /**
   * Whether the post-paint read that settled the axis width has run. A quote whose tags stay within the held
   * width then keeps that width without scheduling another frame.
   */
  private axisWidthSettled = false;
  /** The symbol tag's layout, kept until the symbol or the font moves so a quote tick leaves it alone. */
  private symbolLayout: { readonly key: string; readonly layout: TagLayout } = {
    key: '',
    layout: { width: 0, glyphs: [] },
  };
  /** Formatted tag texts and layouts, kept until prices, symbol or font move. */
  private texts: TagTexts = {
    key: '',
    font: '',
    layouts: {
      ask: { width: 0, glyphs: [] },
      bid: { width: 0, glyphs: [] },
      last: { width: 0, glyphs: [] },
      symbol: { width: 0, glyphs: [] },
    },
    priceWidth: 0,
    widestWidth: 0,
  };

  constructor(options: PriceAxisTagsOptions = defaultTagOptions()) {
    super();
    this.options = { ...options };
    // The view list is stable: the library caches views by array identity. The tag boxes are painted on
    // the overlay axis canvas, so the view's only job is to hand the paint the library starts to it.
    const syncRenderer: IPrimitivePaneRenderer = {
      draw: () => {
        this.onChartPaint?.();
      },
    };
    this.axisViews = [
      {
        zOrder: () => 'top' as const,
        renderer: () => (this.onChartPaint ? syncRenderer : null),
      },
    ];
  }

  /** Mirror the owner's quotes in; the tags follow the prices themselves. */
  update(state: Readonly<PriceAxisTagsState>): void {
    if (this.applyState(state)) {
      this.requestUpdate?.();
    }
  }

  /**
   * Mirrors the quotes in when the caller's native price-line mutation already scheduled a Light
   * repaint: that repaint runs every primitive's `updateAllViews`, which redraws the tags, so the
   * full invalidation that would lay the whole chart out again is not asked for.
   */
  updateForPendingRepaint(state: Readonly<PriceAxisTagsState>): void {
    this.applyState(state);
  }

  /** Mirrors the quotes in for the overlay canvas, which repaints the tags: no invalidation is asked for. */
  updateForOverlay(state: Readonly<PriceAxisTagsState>): void {
    this.applyState(state);
  }

  /** Routes the chart's price-axis paints to the overlay canvases, which repaint the tags. */
  setOnChartPaint(callback: (() => void) | undefined): void {
    this.onChartPaint = callback;
  }

  /** Whether any tag is drawn, which the countdown checks before asking the library for a repaint. */
  hasVisibleTags(): boolean {
    return TAG_SIDES.some((side) => !Number.isNaN(this.shownY[side]));
  }

  /** Paints the tags onto the overlay axis canvas, in its CSS-pixel space. */
  paintTo(context: CanvasRenderingContext2D, paneHeight: number): void {
    this.paneHeight = paneHeight;
    this.layoutTags();
    for (const side of TAG_SIDES) {
      this.paintSide(context, side);
    }
  }

  /** Mirrors the prices in and reserves the width their tags need; answers whether anything moved. */
  private applyState(state: Readonly<PriceAxisTagsState>): boolean {
    const countdownUnder = state.countdownUnder ?? 'bid';
    const pairHidden = state.pairHidden === true;
    const changed =
      this.state.ask !== state.ask ||
      this.state.bid !== state.bid ||
      this.state.last !== state.last ||
      this.countdownUnder() !== countdownUnder ||
      this.pairHidden() !== pairHidden;
    this.state.ask = state.ask;
    this.state.bid = state.bid;
    this.state.last = state.last;
    this.state.countdownUnder = countdownUnder;
    this.state.pairHidden = pairHidden;
    if (changed) {
      this.reserveAxisWidthForTags();
      if (!this.axisWidthSettled) {
        this.holdAxisWidthAfterPaint();
      }
    }
    return changed;
  }

  /** Which tag the countdown sits under; the Bid until the owner says the last price. */
  private countdownUnder(): QuoteSide {
    return this.state.countdownUnder ?? 'bid';
  }

  /** Whether the Bid and Ask tags are hidden, their prices still handed in. */
  private pairHidden(): boolean {
    return this.state.pairHidden === true;
  }

  /** The chart's symbol; the symbol tag follows it, so a new instrument re-lays it out at once. */
  setSymbol(symbol: string): void {
    if (symbol === this.symbol) {
      return;
    }
    this.symbol = symbol;
    this.axisWidthSettled = false;
    this.tagsChanged();
  }

  /** The colours the Bid and ask setting names, and whether the symbol name tag is drawn. */
  applyOptions(options: Partial<PriceAxisTagsOptions>): void {
    this.options = { ...this.options, ...options };
    this.axisWidthSettled = false;
    this.tagsChanged();
  }

  /** Whether the symbol name tag is drawn, which the dev test hook reads back. */
  symbolNameLabel(): boolean {
    return this.options.symbolNameLabel;
  }

  attached(params: SeriesAttachedParameter<Time>): void {
    super.attached(params);
    this.configuredMinimumWidth = params.series.priceScale().options().minimumWidth;
    this.heldAxisWidth = this.configuredMinimumWidth;
    this.axisWidthSettled = false;
  }

  detached(): void {
    super.detached();
    this.hideTags();
    cancelAnimationFrame(this.widthFrame);
    this.widthFrame = 0;
    this.onChartPaint = undefined;
    this.configuredMinimumWidth = 0;
    this.heldAxisWidth = 0;
    this.axisWidthSettled = false;
    this.state.ask = undefined;
    this.state.bid = undefined;
    this.state.last = undefined;
    this.state.countdownUnder = undefined;
    this.state.pairHidden = undefined;
  }

  priceAxisPaneViews(): readonly IPrimitivePaneView[] {
    return this.axisViews;
  }

  /** Runs on every chart update, before the axis is painted; the post-paint width read uses this snapshot. */
  updateAllViews(): void {
    this.refreshPaneHeight();
    this.layoutTags();
  }

  /** Places every tag's box from the current prices, hiding the ones with no text or off the pane. */
  private layoutTags(): void {
    const height = priceTagHeight(this.labelFontSize());
    const tops = quoteTagTops(this.tagCentres(), height);
    for (const side of TAG_SIDES) {
      this.shownY[side] = this.shownCentre(side, tops[side], height);
    }
  }

  /**
   * Axis coordinates of the quote's three prices, with the Ask and the Bid hidden while the Bid and
   * ask setting hides their tags. A hidden pair still keeps the Bid's place while the countdown hangs
   * under it and a Last Price is drawn, so the last tag clears the box the countdown fills.
   */
  private tagCentres(): QuoteTagCentres {
    const lastY = this.coordinateOf(this.state.last);
    const pairHidden = this.pairHidden();
    const countdownUnder = this.countdownUnder();
    const keepsBidPlace = pairHidden && lastY !== null && countdownUnder === 'bid';
    return {
      askY: pairHidden ? null : this.coordinateOf(this.state.ask),
      bidY: pairHidden && !keepsBidPlace ? null : this.coordinateOf(this.state.bid),
      lastY,
      countdownUnder,
    };
  }

  /**
   * A change the layout depends on: widen the axis before the paint that first draws the boxes, and
   * repaint. The post-paint read then holds whatever the settled width turned out to be.
   */
  private tagsChanged(): void {
    this.reserveAxisWidthForTags();
    this.requestUpdate?.();
    if (!this.axisWidthSettled) {
      this.holdAxisWidthAfterPaint();
    }
  }

  /** Centre of a tag's box when it is drawn, NaN when it has no text or its box leaves the pane. */
  private shownCentre(side: TagSide, top: number, height: number): number {
    const centre = top + height / 2;
    const onPane = Number.isFinite(centre) && centre >= 0 && centre <= this.paneHeight;
    return onPane && this.text(side) !== '' ? centre : NaN;
  }

  private hideTags(): void {
    for (const side of TAG_SIDES) {
      this.shownY[side] = NaN;
    }
  }

  /**
   * Reads the settled axis width once the tags have been drawn.
   *
   * The width is only final after the paint that lays the labels out, so
   * measuring before it would hold the width the axis had *without* them —
   * the very narrowing this guards against.
   */
  private holdAxisWidthAfterPaint(): void {
    if (this.widthFrame !== 0) {
      return;
    }
    this.widthFrame = requestAnimationFrame(() => {
      this.widthFrame = 0;
      this.holdAxisWidth();
    });
  }

  /**
   * Holds the price axis at the widest width it has needed, so a label that stops
   * being drawn cannot narrow it.
   *
   * The Bid/Ask tags leave the pane as soon as the price ticks outside the visible
   * range, and a label that stops being measured narrows the axis — which widens
   * the pane by those pixels and slides the whole chart sideways. A price sitting
   * on that boundary therefore shook the chart left and right on every tick, and
   * the same happened whenever the tags came back. Holding the width costs a few
   * pixels once and removes the movement.
   */
  private holdAxisWidth(): void {
    const scale = this.series?.priceScale();
    if (scale === undefined) {
      return;
    }
    // The tags are painted here, so the library's own width no longer includes
    // them: the axis must also be at least as wide as the boxes drawn.
    const shown = TAG_SIDES.some((side) => !Number.isNaN(this.shownY[side]));
    const width = Math.max(scale.width(), shown ? this.texts.widestWidth : 0);
    this.raiseAxisWidth(scale, width);
    this.axisWidthSettled = true;
  }

  private raiseAxisWidth(scale: IPriceScaleApi, width: number): void {
    if (width > this.heldAxisWidth) {
      this.heldAxisWidth = width;
      scale.applyOptions({ minimumWidth: width });
    }
  }

  /**
   * Widens the axis for the tag boxes before the paint that first draws them.
   *
   * The library no longer counts the tags in its own width, so waiting for the
   * post-paint read left one frame at the narrower axis: the pane then narrowed
   * a frame later and the visible logical range slid by a bar.
   */
  private reserveAxisWidthForTags(): void {
    const scale = this.series?.priceScale();
    if (scale === undefined) {
      return;
    }
    const { widestWidth } = this.tagTexts();
    if (widestWidth > this.heldAxisWidth) {
      this.axisWidthSettled = false;
    }
    this.raiseAxisWidth(scale, widestWidth);
  }

  /**
   * Releases the held width, so the next instrument sizes its axis from its own
   * prices instead of the widest label the previous one happened to show.
   */
  releaseAxisWidth(): void {
    this.heldAxisWidth = this.configuredMinimumWidth;
    this.axisWidthSettled = false;
    const scale = this.series?.priceScale();
    if (scale !== undefined && scale.options().minimumWidth !== this.configuredMinimumWidth) {
      scale.applyOptions({ minimumWidth: this.configuredMinimumWidth });
    }
  }

  private coordinateOf(price: number | undefined): number | null {
    if (price === undefined || this.series === null) {
      return null;
    }
    return this.series.priceToCoordinate(price);
  }

  /** The text a tag writes: a formatted price, or the symbol while the Symbol name label draws it. */
  private text(side: TagSide): string {
    if (side === 'symbol') {
      return this.options.symbolNameLabel ? this.symbol : '';
    }
    if (side === 'last') {
      return this.priceText(this.state.last);
    }
    return this.pairHidden() ? '' : this.priceText(side === 'ask' ? this.state.ask : this.state.bid);
  }

  private priceText(price: number | undefined): string {
    const formatter = this.series?.priceFormatter();
    return formatter === undefined || price === undefined ? '' : formatter.format(price);
  }

  /**
   * Every tag's text and fixed-cell layout, kept until a price, the symbol or the
   * font changes. The price tags share one box width: with the same number of
   * characters it is already equal, and a price that gains a digit widens them all.
   */
  private tagTexts(): TagTexts {
    const ask = this.text('ask');
    const bid = this.text('bid');
    const last = this.text('last');
    const symbol = this.text('symbol');
    const font = this.labelFont();
    const key = `${ask}|${bid}|${last}|${symbol}|${font}`;
    if (this.texts.key === key) {
      return this.texts;
    }
    const fontSize = this.labelFontSize();
    const layouts = {
      ask: tagLayout(ask, font, fontSize),
      bid: tagLayout(bid, font, fontSize),
      last: tagLayout(last, font, fontSize),
      symbol: this.symbolLayoutOf(symbol, font, fontSize),
    };
    const priceWidth = Math.max(layouts.ask.width, layouts.bid.width, layouts.last.width);
    this.texts = { key, font, layouts, priceWidth, widestWidth: Math.max(priceWidth, layouts.symbol.width) };
    return this.texts;
  }

  /** The symbol tag's layout, kept until the symbol or the font moves so a quote tick leaves it alone. */
  private symbolLayoutOf(symbol: string, font: string, fontSize: number): TagLayout {
    const key = `${symbol}|${font}`;
    if (this.symbolLayout.key === key) {
      return this.symbolLayout.layout;
    }
    const layout = tagLayout(symbol, font, fontSize);
    this.symbolLayout = { key, layout };
    return layout;
  }

  /** The box each tag is painted in: the price tags share one width, the symbol its own. */
  private boxWidth(texts: TagTexts, side: TagSide): number {
    return side === 'symbol' ? texts.layouts.symbol.width : texts.priceWidth;
  }

  /** The colour a tag is filled with; the symbol keeps the Bid's. */
  private tagColor(side: TagSide): string {
    if (side === 'ask') {
      return this.options.askColor;
    }
    return side === 'last' ? this.options.lastColor : this.options.bidColor;
  }

  /** Box and fixed-cell digits, in the overlay axis canvas' own coordinates. */
  private paintSide(context: CanvasRenderingContext2D, side: TagSide): void {
    const centre = this.shownY[side];
    if (Number.isNaN(centre)) {
      return;
    }
    const texts = this.tagTexts();
    const height = priceTagHeight(this.labelFontSize());
    const backColor = this.tagColor(side);
    paintTag(context, {
      layout: texts.layouts[side],
      width: this.boxWidth(texts, side),
      font: texts.font,
      backColor,
      textColor: axisTagTextColor(backColor),
      top: Math.round(centre - height / 2),
      height,
    });
  }
}
