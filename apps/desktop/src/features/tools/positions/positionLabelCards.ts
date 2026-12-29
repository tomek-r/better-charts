import { darkPalette } from '../../../shared/theme/palette';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import type { ChartDrawingPaintTarget, ChartToolHost } from '../../chart/engine/tools/toolContract';
import {
  cardBoxCentredOn,
  labelCardRowHeight,
  measureLabelCard,
  opaqueColorOf,
  paintLabelCard,
  setLabelCardFont,
  type LabelCardBox,
  type LabelCardSize,
} from '../geometry/labelCard';
import type { PaneSize } from '../geometry/lineGeometry';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import { positionAnchorsOf, positionOutcomeOf, type PositionPane } from './positionGeometry';
import { isPositiveNumber, type PositionSide } from './positionLevels';
import {
  positionLabels,
  type PositionLabelForm,
  type PositionLabels,
  type PositionLabelSizing,
  type PositionMoneySign,
} from './positionLabels';
import { positionMoneyRates, type PositionMoneyRates } from './positionMoney';

/**
 * The three label cards a position paints: its target and stop in their own opaque colours clear of their
 * level lines on the side away from the entry, and its middle label on the entry line in the colour of the
 * money it shows. Every card is held inside the pane.
 */

/** The settings a position's label cards are written from. */
export const COMPACT_STATS_INPUT_ID = 'compactStats';
export const ALWAYS_SHOW_STATS_INPUT_ID = 'alwaysShowStats';
export const TEXT_COLOR_INPUT_ID = 'textColor';
export const FONT_SIZE_INPUT_ID = 'fontSize';

/** The size a position's labels start at, in pane CSS px. */
export const POSITION_TEXT_FONT_SIZE = 12;

/** How far a level's card stands clear of the level line, in pane CSS px. */
const LEVEL_CARD_GAP_PX = 4;

/** The card colours of a position's middle label: green for a gain, red for a loss, grey for no money. */
const GAIN_CARD_COLOR = '#089981';
const LOSS_CARD_COLOR = '#f23645';
const NO_MONEY_CARD_COLOR = '#808080';

/** The decimals a price reads with while the chart's price scale names none. */
const DEFAULT_PRICE_DIGITS = 2;

/** The sizes of a position's three label cards, in pane CSS px. */
export interface PositionCardSizes {
  readonly target: LabelCardSize;
  readonly stop: LabelCardSize;
  readonly middle: LabelCardSize;
}

/** The boxes a position's three label cards cover, in pane CSS px. */
export interface PositionCardBoxes {
  readonly target: LabelCardBox;
  readonly stop: LabelCardBox;
  readonly middle: LabelCardBox;
}

/** The colours the target and the stop cards fill with, each made opaque before it paints. */
export interface PositionLevelCardColours {
  readonly target: string;
  readonly stop: string;
}

/** The account sizing and the two level colours the tool hands its label cards. */
export interface PositionLabelPaint {
  readonly sizing: PositionLabelSizing;
  readonly targetColor: string;
  readonly stopColor: string;
}

/** One card's rows and the colour its box fills with. */
interface PositionCardText {
  readonly rows: readonly string[];
  readonly background: string;
}

/** The three cards' rows and background colours. */
interface PositionCardTexts {
  readonly target: PositionCardText;
  readonly stop: PositionCardText;
  readonly middle: PositionCardText;
}

/** Whether a position shows its label cards: while selected or hovered, or always with the switch on. */
export function positionLabelsShown(context: GeometricDrawingContext): boolean {
  return context.selected || context.hovered || context.settings[ALWAYS_SHOW_STATS_INPUT_ID] === true;
}

/**
 * The three cards' boxes for one position: the level cards clear of their own lines on the side away from
 * the entry and the middle card centred on the entry line, every card held inside the pane.
 */
export function positionCardBoxes(pane: PositionPane, sizes: PositionCardSizes, page: PaneSize): PositionCardBoxes {
  const centreX = (pane.entryX + pane.rightEdgeX) / 2;
  return {
    target: cardBoxCentredOn(centreX, levelCardTop(pane.targetY, pane.entryY, sizes.target.height), sizes.target, page),
    stop: cardBoxCentredOn(centreX, levelCardTop(pane.stopY, pane.entryY, sizes.stop.height), sizes.stop, page),
    middle: cardBoxCentredOn(centreX, pane.entryY - sizes.middle.height / 2, sizes.middle, page),
  };
}

/** The top a level's card sits at: clear of the level line on the side away from the entry. */
function levelCardTop(levelY: number, entryY: number, height: number): number {
  return levelY < entryY ? levelY - LEVEL_CARD_GAP_PX - height : levelY + LEVEL_CARD_GAP_PX;
}

/** Paints a position's three label cards over its boxes, and nothing while the position shows none. */
export function paintPositionLabels(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  side: PositionSide,
  pane: PositionPane,
  paint: PositionLabelPaint,
): void {
  if (!positionLabelsShown(context)) {
    return;
  }
  const labels = positionLabelsOf(context, side, paint.sizing);
  if (labels === undefined) {
    return;
  }
  paintPositionCards(target, context, labels, pane, { target: paint.targetColor, stop: paint.stopColor });
}

/** Paints one position's target, stop and middle cards in their own colours. */
export function paintPositionCards(
  target: ChartDrawingPaintTarget,
  context: GeometricDrawingContext,
  labels: PositionLabels,
  pane: PositionPane,
  colours: PositionLevelCardColours,
): void {
  const ctx = target.context;
  const fontSize = fontSizeOf(context.settings);
  const rowHeight = labelCardRowHeight(fontSize);
  ctx.save();
  setLabelCardFont(ctx, fontSize);
  const texts: PositionCardTexts = {
    target: { rows: [labels.target], background: opaqueColorOf(colours.target) },
    stop: { rows: [labels.stop], background: opaqueColorOf(colours.stop) },
    middle: { rows: labels.middleLines, background: middleCardColorOf(labels.middleMoney) },
  };
  const sizes: PositionCardSizes = {
    target: measureLabelCard(ctx, texts.target.rows, rowHeight),
    stop: measureLabelCard(ctx, texts.stop.rows, rowHeight),
    middle: measureLabelCard(ctx, texts.middle.rows, rowHeight),
  };
  const boxes = positionCardBoxes(pane, sizes, context.host.geometry.viewport().chartRect);
  const textColor = textColorOf(context.settings);
  paintCard(ctx, boxes.target, rowHeight, texts.target, textColor);
  paintCard(ctx, boxes.stop, rowHeight, texts.stop, textColor);
  paintCard(ctx, boxes.middle, rowHeight, texts.middle, textColor);
  ctx.restore();
}

/** Paints one card: its box in its own opaque colour and its rows in the drawing's text colour. */
function paintCard(
  ctx: CanvasRenderingContext2D,
  box: LabelCardBox,
  rowHeight: number,
  text: PositionCardText,
  color: string,
): void {
  paintLabelCard(ctx, box, rowHeight, {
    rows: text.rows,
    color,
    background: { visible: true, color: text.background },
  });
}

/** The card colour of the money a middle label shows. */
function middleCardColorOf(money: PositionMoneySign): string {
  if (money === 'none') {
    return NO_MONEY_CARD_COLOR;
  }
  return money === 'loss' ? LOSS_CARD_COLOR : GAIN_CARD_COLOR;
}

/** One position's three labels from its anchors, its account sizing and the chart's market readings. */
function positionLabelsOf(
  context: GeometricDrawingContext,
  side: PositionSide,
  sizing: PositionLabelSizing,
): PositionLabels | undefined {
  const position = positionAnchorsOf(context.anchors, side);
  if (position === undefined) {
    return undefined;
  }
  const { host } = context;
  return positionLabels({
    prices: position.prices,
    priceDigits: priceDigitsOf(host),
    sizing,
    rates: positionRatesOf(host),
    outcome: positionOutcomeOf(host, position),
    currentPrice: currentPriceOf(host, side),
    form: labelFormOf(context.settings),
  });
}

/** The broker's rates for the account's money, from the shown instrument and the account it belongs to. */
function positionRatesOf(host: ChartToolHost): PositionMoneyRates | undefined {
  const instrument = host.currentMarket.instrument?.();
  const accountMoney = host.currentMarket.accountMoney?.();
  if (instrument === undefined || accountMoney === undefined) {
    return undefined;
  }
  return positionMoneyRates(instrument, accountMoney.currency, accountMoney.currencyDigits);
}

/**
 * The price an open position's money is read at: the bid for a long, the ask for a short. A quote left from
 * another symbol is no price for the position the chart shows now, so it reads no price at all.
 */
function currentPriceOf(host: ChartToolHost, side: PositionSide): number | undefined {
  const quote = host.currentMarket.quote();
  if (quote === undefined || quote.symbol !== host.currentMarket.symbol()) {
    return undefined;
  }
  const price = Number(side === 'long' ? quote.bid : quote.ask);
  return isPositiveNumber(price) ? price : undefined;
}

/** The price decimals the chart's own labels write with: the price scale's, else the app's default. */
function priceDigitsOf(host: ChartToolHost): number {
  return host.barSeries.pricePrecision ?? DEFAULT_PRICE_DIGITS;
}

/** The form a position's labels are written in, compact when its switch is on. */
function labelFormOf(settings: SettingValues): PositionLabelForm {
  return settings[COMPACT_STATS_INPUT_ID] === true ? 'compact' : 'normal';
}

/** The colour a position's label cards are written in, the dark theme's text colour until one is chosen. */
function textColorOf(settings: SettingValues): string {
  const color = settings[TEXT_COLOR_INPUT_ID];
  return typeof color === 'string' ? color : darkPalette.text;
}

/** The size a position's label cards are written at, its default until another is chosen. */
function fontSizeOf(settings: SettingValues): number {
  const size = settings[FONT_SIZE_INPUT_ID];
  return typeof size === 'number' ? size : POSITION_TEXT_FONT_SIZE;
}
