import { DAYS_PER_WEEK, MONTHS_PER_YEAR, MS_PER_SECOND, SECONDS_PER_DAY } from '../../shared/time/units';
import type { RenderBar } from '../chart/engine/bars/renderBar';

/** The calendar unit a period-anchored reading starts a new period on. */
export type PeriodAnchor = 'day' | 'week' | 'month';

/**
 * A UTC week starts on the Monday, and 1970-01-01 — the day the epoch counts from — was a Thursday, so the
 * day index shifts by three before the weeks are counted.
 */
const DAYS_BEFORE_FIRST_MONDAY = 3;

/**
 * Which period of the anchor `timeSeconds` falls in, as a whole number that changes exactly when a new
 * period starts: the UTC day, the Monday-based UTC week, or the UTC month.
 */
export function periodKeyOf(timeSeconds: number, anchor: PeriodAnchor): number {
  const day = Math.floor(timeSeconds / SECONDS_PER_DAY);
  if (anchor === 'day') {
    return day;
  }
  if (anchor === 'week') {
    return Math.floor((day + DAYS_BEFORE_FIRST_MONDAY) / DAYS_PER_WEEK);
  }
  const date = new Date(timeSeconds * MS_PER_SECOND);
  return date.getUTCFullYear() * MONTHS_PER_YEAR + date.getUTCMonth();
}

/** The anchor `value` names, or `fallback` when a stored value names none of the three periods. */
export function periodAnchorOf(value: string, fallback: PeriodAnchor): PeriodAnchor {
  if (value === 'day' || value === 'week' || value === 'month') {
    return value;
  }
  return fallback;
}

/** One period's price span: the high and the low it reached and the close it ended on. */
export interface PeriodOhlc {
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/** A bar alone as the span of a period that holds nothing else yet. */
function periodOf(bar: RenderBar): PeriodOhlc {
  return { high: bar.high, low: bar.low, close: bar.close };
}

/** The period a bar widens: its high raises the high, its low lowers the low and its close ends it. */
function widened(period: PeriodOhlc, bar: RenderBar): PeriodOhlc {
  return { high: Math.max(period.high, bar.high), low: Math.min(period.low, bar.low), close: bar.close };
}

/**
 * The span of the period the chart is in and the span of the period before it, which is the one a reading
 * anchored to a period boundary reports. Only a bar that closed moves the spans on, so a tick of the forming
 * bar changes nothing.
 */
export class PeriodOhlcTracker {
  private anchor: PeriodAnchor = 'day';
  private currentKey: number | null = null;
  private current: PeriodOhlc | null = null;
  private prior: PeriodOhlc | null = null;

  /** Starts over on the anchor the settings name, with no period behind it yet. */
  reset(anchor: PeriodAnchor): void {
    this.anchor = anchor;
    this.currentKey = null;
    this.current = null;
    this.prior = null;
  }

  /**
   * The span a bar reads before it joins a period: the completed period when the bar lies past it, and the
   * one before the bar's own period otherwise. Read from the state as of the last closed bar, never moving it.
   */
  priorAt(bar: RenderBar): PeriodOhlc | null {
    const key = periodKeyOf(bar.time, this.anchor);
    if (this.currentKey !== null && key !== this.currentKey) {
      return this.current;
    }
    return this.prior;
  }

  /** Moves the spans on to a bar that closed: a new period pushes the one it ends to the period before. */
  commit(bar: RenderBar): void {
    const key = periodKeyOf(bar.time, this.anchor);
    if (this.currentKey === key && this.current !== null) {
      this.current = widened(this.current, bar);
      return;
    }
    if (this.currentKey !== null) {
      this.prior = this.current;
    }
    this.currentKey = key;
    this.current = periodOf(bar);
  }
}
