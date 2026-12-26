/**
 * Everything the interval selector offers: the MT5 timeframes of
 * `config/timeframes.json` (see `timeframes.ts`) plus the tick-built intervals
 * this app builds itself from the chart symbol's raw ticks.
 *
 * A tick, seconds or range code (`T10`, `S5`, `R10`) is frontend-only and never reaches the EA:
 * no MT5 series carries it, so the bridge is asked for ticks instead of a history
 * window. An aggregated code (`M7`, `MN4`) never reaches it either: the chart asks
 * for its base timeframe and groups those candles itself. Which codes exist, and
 * what each one needs, is `chartIntervalModel.ts`; any tick count it allows is a
 * tick interval here, while the menu lists the four presets below.
 */
import {
  chartIntervalLabel,
  chartIntervalLongLabel,
  chartIntervalOf,
  MAX_RANGE_TICKS_PER_BAR,
  MAX_TICKS_PER_BAR,
  type AggregatedInterval,
} from './chartIntervalModel';
import { timeframeSeconds, timeframeSection, type TimeframeSection } from './timeframes';

/**
 * How the bars of an interval are grouped from the symbol's raw ticks: a count of
 * ticks (`T10`), a block of seconds (`S5`) or a range of price (`R10`, n ticks of
 * the symbol's own tick size wide). Every kind is built by this app, so no MT5
 * series carries it.
 */
export type TickGrouping =
  | { readonly kind: 'ticks'; readonly ticksPerBar: number }
  | { readonly kind: 'seconds'; readonly seconds: number }
  | { readonly kind: 'range'; readonly rangeTicks: number };

/** Bars of N ticks, listed as TradingView lists them: 1T, 10T, 100T, 1000T. */
export interface TickInterval {
  /** The code the selector stores and compares; it is never sent to the bridge. */
  readonly code: string;
  /** The ticks one bar groups. */
  readonly ticksPerBar: number;
  /** Label of the interval's button: `10T`. */
  readonly label: string;
  /** Label of the interval's menu row: `10 ticks`. */
  readonly longLabel: string;
}

/** The tick counts the interval menu offers; the model recognises every count up to its own cap. */
const TICK_PRESET_COUNTS: readonly number[] = [1, 10, 100, 1000];

/** The presets, labelled by the model so a preset and a typed tick code can never read differently. */
export const TICK_INTERVALS: readonly TickInterval[] = TICK_PRESET_COUNTS.map((ticksPerBar) => {
  const code = `T${ticksPerBar}`;
  return { code, ticksPerBar, label: chartIntervalLabel(code), longLabel: chartIntervalLongLabel(code) };
});

/** Bars of N ticks of price, the ranges TradingView lists: 10R, 50R, 100R, 500R. */
export interface RangeInterval {
  /** The code the selector stores and compares; it is never sent to the bridge. */
  readonly code: string;
  /** The ticks of price one bar spans. */
  readonly rangeTicks: number;
  /** Label of the interval's button: `10R`. */
  readonly label: string;
  /** Label of the interval's menu row: `Range 10`. */
  readonly longLabel: string;
}

/** The range counts the interval menu offers; the model recognises every count up to its own cap. */
export const RANGE_PRESET_COUNTS: readonly number[] = [10, 50, 100, 500];

/** The presets, labelled by the model so a preset and a typed range code can never read differently. */
export const RANGE_INTERVALS: readonly RangeInterval[] = RANGE_PRESET_COUNTS.map((rangeTicks) => {
  const code = `R${rangeTicks}`;
  return { code, rangeTicks, label: chartIntervalLabel(code), longLabel: chartIntervalLongLabel(code) };
});

/**
 * The grouping the bars of `code` are built from, or undefined for a timeframe, an
 * aggregated interval, a missing code and a code the interval model does not know.
 */
export function tickGroupingOf(code: string | undefined): TickGrouping | undefined {
  // A missing code reads as "undefined", which has no code shape.
  const interval = chartIntervalOf(String(code));
  if (interval?.kind === 'ticks') {
    return { kind: 'ticks', ticksPerBar: interval.ticksPerBar };
  }
  if (interval?.kind === 'seconds') {
    return { kind: 'seconds', seconds: interval.seconds };
  }
  return interval?.kind === 'range' ? { kind: 'range', rangeTicks: interval.rangeTicks } : undefined;
}

/**
 * Whether `code` names an interval this app builds from the chart symbol's raw
 * ticks: an N-tick, an N-second or an N-range one, which no MT5 series carries.
 */
export function isTickBuiltInterval(code: string | undefined): boolean {
  return tickGroupingOf(code) !== undefined;
}

/**
 * Whether the bars of `code` have no span of time of their own: an N-tick or an N-range
 * bar is counted in ticks, so the clock cannot tell where it ends and no timeframe is
 * comparable with it.
 */
export function isSpanlessInterval(code: string): boolean {
  const kind = chartIntervalOf(code)?.kind;
  return kind === 'ticks' || kind === 'range';
}

/**
 * The ticks the bars of `code` group, or undefined for a timeframe, a seconds, a range or
 * an aggregated interval, and for a code the interval model does not know.
 */
export function ticksPerBarOf(code: string | undefined): number | undefined {
  const grouping = tickGroupingOf(code);
  return grouping?.kind === 'ticks' ? grouping.ticksPerBar : undefined;
}

/** Whether `code` names an interval whose bars group a number of ticks. */
export function isTickInterval(code: string | undefined): boolean {
  return ticksPerBarOf(code) !== undefined;
}

/** The seconds the bars of `code` span, or undefined for a code that is no seconds interval. */
export function secondsPerBarOf(code: string | undefined): number | undefined {
  const grouping = tickGroupingOf(code);
  return grouping?.kind === 'seconds' ? grouping.seconds : undefined;
}

/** The ticks of price the bars of `code` span, or undefined for a code that is no range interval. */
export function rangeTicksOf(code: string | undefined): number | undefined {
  const grouping = tickGroupingOf(code);
  return grouping?.kind === 'range' ? grouping.rangeTicks : undefined;
}

/** The aggregated interval `code` names, or undefined for an unknown code, a missing one or any other interval. */
export function aggregatedIntervalOf(code: string | undefined): AggregatedInterval | undefined {
  // A missing code reads as "undefined", which has no code shape.
  const interval = chartIntervalOf(String(code));
  return interval?.kind === 'aggregated' ? interval : undefined;
}

/**
 * The native timeframe the bridge is asked for to draw `code`: the base timeframe an aggregated
 * interval is grouped from, and `code` itself for every interval MT5 serves as it is.
 */
export function seriesTimeframeOf(code: string): string {
  return aggregatedIntervalOf(code)?.base ?? code;
}

/**
 * The base bars a window of `bars` candles of `code` needs: an aggregated bar is `count` base bars
 * of its series, every other bar one of its own. The adapter clamps the result to its own bound.
 */
export function seriesBarsOf(code: string, bars: number): number {
  return bars * (aggregatedIntervalOf(code)?.count ?? 1);
}

/** A native series and the bars to ask it for. */
export interface SeriesRequest {
  timeframe: string;
  bars: number;
}

/** The native series and base-bar count the bridge is asked for to draw `bars` candles of `code`. */
export function seriesRequestOf(code: string, bars: number): SeriesRequest {
  return { timeframe: seriesTimeframeOf(code), bars: seriesBarsOf(code, bars) };
}

/** `T10` → `10T`, `T37` → `37T`; an MT5 code keeps its own short label. */
export function intervalLabel(code: string): string {
  return chartIntervalLabel(code);
}

/** `T10` → `10 ticks`, `T37` → `37 ticks`; an MT5 code keeps its own long label. */
export function intervalLongLabel(code: string): string {
  return chartIntervalLongLabel(code);
}

/** The menu lists ticks, seconds and ranges in sections of their own, before the MT5 timeframes. */
export type IntervalSection = 'ticks' | 'seconds' | 'range' | TimeframeSection;

export function intervalSection(code: string): IntervalSection {
  const grouping = tickGroupingOf(code);
  if (grouping?.kind === 'ticks') {
    return 'ticks';
  }
  if (grouping?.kind === 'seconds') {
    return 'seconds';
  }
  return grouping?.kind === 'range' ? 'range' : timeframeSection(code);
}

/**
 * Where an interval sorts: ticks first, then ranges, then time-based intervals, and by count or length
 * within each group. The offsets keep the three groups apart because a tick code counts at most
 * `MAX_TICKS_PER_BAR` and a range code counts at most `MAX_RANGE_TICKS_PER_BAR`, while time-based
 * intervals start at 1 second.
 */
export function intervalOrderKey(code: string): number {
  const grouping = tickGroupingOf(code);
  if (grouping?.kind === 'ticks') {
    return grouping.ticksPerBar - MAX_TICKS_PER_BAR - MAX_RANGE_TICKS_PER_BAR - 2;
  }
  if (grouping?.kind === 'range') {
    return grouping.rangeTicks - MAX_RANGE_TICKS_PER_BAR - 1;
  }
  return timeframeSeconds(code);
}

/** The chart header's groups, in the order `intervalOrderKey` sorts them: ticks, ranges, then time-based ones. */
export type IntervalGroup = 'ticks' | 'range' | 'time';

/** The group `code` belongs to: a tick interval, a range interval, or every time-based one, seconds included. */
export function intervalGroup(code: string): IntervalGroup {
  const kind = tickGroupingOf(code)?.kind;
  if (kind === 'ticks') {
    return 'ticks';
  }
  return kind === 'range' ? 'range' : 'time';
}
