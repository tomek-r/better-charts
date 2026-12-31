import { formatCompactNumber } from '../../../shared/compactNumber';
import type { ChartToolHost } from '../../chart/engine/tools/toolContract';
import { fractionalSlotOf } from '../geometry/anchorPoint';
import type { GeometricDrawingContext } from '../geometry/pointDrawingTool';
import { priceChangeRowOf, priceChangeTextsOf, timeSpanTextsOf } from '../lines/lineMeasures';
import type { PriceChangeSwitches, TimeSpanSwitches } from '../lines/lineMeasures';
import { readSwitch } from '../lines/lineSettings';
import { joinText, signedText } from '../lines/lineStats';

/**
 * The texts a range's card shows: the price change between its two ends, the bars and the time the range
 * spans, and the tick volume of the loaded bars the range covers. Each measure is '' while its own switch is
 * off, and a row whose parts are all '' is left out, so a card keeps its row order whichever switches it has.
 */

/** The ids of the switches a range card reads: one id per measure, so every measurer names its own card. */
export const showPriceRange = 'showPriceRange';
export const showPercentRange = 'showPercentRange';
export const showTicksRange = 'showTicksRange';
export const showBarsRange = 'showBarsRange';
export const showDateTimeRange = 'showDateTimeRange';
export const showVolume = 'showVolume';

/** What the volume row reads while the loaded bars cover only part of the range: any total would be too small. */
const UNKNOWN_VOLUME_TEXT = 'Vol —';

/** The switches a price range's price row reads: the price change, its percentage and its ticks. */
const PRICE_CHANGE_SWITCHES: PriceChangeSwitches = {
  priceRange: showPriceRange,
  percentRange: showPercentRange,
  ticksRange: showTicksRange,
};

/** The switches a date range's span row reads: the bars and the time it spans. */
const TIME_SPAN_SWITCHES: TimeSpanSwitches = {
  barsRange: showBarsRange,
  dateTimeRange: showDateTimeRange,
};

/** The two instants a range spans, in the order its anchors are drawn. */
interface RangeInstants {
  readonly fromMs: number;
  readonly toMs: number;
}

/** The loaded bar slots a range covers, the earlier end first, both end slots included. */
interface SlotWindow {
  readonly first: number;
  readonly last: number;
}

/** A loaded bar as the volume row reads it. */
type LoadedBar = ChartToolHost['barSeries']['bars'][number];

/** The price change row: the change with its percentage, then its ticks, each part while its switch is on. */
export function priceRangeText(context: GeometricDrawingContext): string {
  return priceChangeRowOf(priceChangeTextsOf(context, PRICE_CHANGE_SWITCHES));
}

/** The rows under the price row: the bars and the time the range spans, then the volume of its bars. */
export function dateRangeTexts(context: GeometricDrawingContext): string[] {
  const instants = rangeInstantsOf(context);
  if (instants === undefined) {
    return [];
  }
  const span = timeSpanTextsOf(context, TIME_SPAN_SWITCHES);
  const spanMs = instants.toMs - instants.fromMs;
  const spanRow = joinText([signedMeasure(spanMs, span.bars), signedMeasure(spanMs, span.duration)]);
  const rows = [spanRow, volumeRowOf(context, instants)];
  return rows.filter((row) => row !== '');
}

/** The two instants the range spans, or undefined while either anchor carries no time. */
function rangeInstantsOf(context: GeometricDrawingContext): RangeInstants | undefined {
  const [fromMs, toMs] = context.anchors.map((anchor) => ('timeMs' in anchor ? anchor.timeMs : undefined));
  if (fromMs === undefined || toMs === undefined) {
    return undefined;
  }
  return { fromMs, toMs };
}

/** A span measure's text, signed when the second anchor lies earlier, and '' while the measure is off. */
function signedMeasure(spanMs: number, text: string): string {
  if (text === '') {
    return '';
  }
  return signedText(spanMs, text);
}

/** The volume row: the tick volume of the loaded bars the range covers, and nothing while its switch is off. */
function volumeRowOf(context: GeometricDrawingContext, instants: RangeInstants): string {
  if (!readSwitch(context.settings, showVolume)) {
    return '';
  }
  const slots = slotWindowOf(context, instants);
  if (slots === undefined) {
    return '';
  }
  const bars = context.host.barSeries.bars;
  if (slots.first < 0) {
    return UNKNOWN_VOLUME_TEXT;
  }
  if (slots.first >= bars.length) {
    return '';
  }
  return `Vol ${formatCompactNumber(coveredVolumeOf(bars, slots))}`;
}

/** The rounded slots the range's instants lie on, or undefined while the loaded bars cannot place them. */
function slotWindowOf(context: GeometricDrawingContext, instants: RangeInstants): SlotWindow | undefined {
  const fromSlot = fractionalSlotOf(context.host.barSeries, instants.fromMs);
  const toSlot = fractionalSlotOf(context.host.barSeries, instants.toMs);
  if (!Number.isFinite(fromSlot) || !Number.isFinite(toSlot)) {
    return undefined;
  }
  const roundedFrom = Math.round(fromSlot);
  const roundedTo = Math.round(toSlot);
  return { first: Math.min(roundedFrom, roundedTo), last: Math.max(roundedFrom, roundedTo) };
}

/** The tick volume of the loaded bars the slots cover, both ends included, and none past the loaded bars. */
function coveredVolumeOf(bars: readonly LoadedBar[], slots: SlotWindow): number {
  const lastLoadedSlot = bars.length - 1;
  const covered = bars.slice(slots.first, Math.min(slots.last, lastLoadedSlot) + 1);
  return covered.reduce((total, bar) => total + bar.volume, 0);
}
