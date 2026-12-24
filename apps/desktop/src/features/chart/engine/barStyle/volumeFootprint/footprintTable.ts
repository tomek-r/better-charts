/**
 * The footprint summary table: one column per bar the chart shows and one text per row, written from the same values
 * the footprint's own cells are drawn with. It runs on every paint, so the walk starts at the day the span opens in
 * and carries the session sum and the last total along rather than re-summing them for every bar.
 */

import { PERCENT } from '../../../../../shared/percent';
import { SECONDS_PER_DAY } from '../../../../../shared/time/units';
import type { RenderBar } from '../../bars/renderBar';
import { brokerDayStartSeconds } from '../../legend/legendValues';
import type { BarFootprint } from './footprintData';
import type { FootprintValues } from './footprintModes';
import type { FootprintTableRow } from './footprintTableRows';
import { footprintBarSides, type FootprintBarSides } from './footprintValues';
import { footprintSignedText, footprintVolumeText } from './footprintVolumeText';

/** The decimals a percentage of the table is written with. */
const SHARE_DIGITS = 1;
/** The decimals a delta and a session sum are rounded to: the volumes the wire carries have no more. */
const VOLUME_DECIMALS = 8;
const PERCENT_SUFFIX = '%';
/** What a percentage that rounds to nothing is written as: the zero it rounds to, carrying no sign. */
const ZERO_PERCENT_TEXT = `${(0).toFixed(SHARE_DIGITS)}${PERCENT_SUFFIX}`;
const PLUS_SIGN = '+';
const MINUS_SIGN = '\u2212';
/** What a cell writes for a figure the table cannot show. */
const EMPTY_TEXT = '—';
/** The two bounds a price row spans, whose middle is the price a POC is written at. */
const ROW_BOUNDS = 2;

/** One text of the summary table, with the direction its figure points. */
export interface FootprintTableCell {
  readonly text: string;
  readonly tone: 'up' | 'down' | 'neutral';
}

/** The direction a figure of the table points, or none. */
type CellTone = FootprintTableCell['tone'];

/** One bar's column of the summary table: its cells, or none while the bar has no footprint. */
export interface FootprintTableColumn {
  /** The bar's place among the bars the table was handed. */
  readonly index: number;
  readonly cells: Readonly<Record<FootprintTableRow, FootprintTableCell>> | null;
}

/** Where the table reads the bars and the footprints it writes, and the way it counts them. */
export interface FootprintTableSource {
  readonly bars: readonly RenderBar[];
  readonly footprintOf: (barTime: number) => BarFootprint | undefined;
  readonly values: FootprintValues;
  readonly priceDigits: number;
  readonly intervalSeconds: number;
}

/** The first and the last bar the table shows, both included. */
export interface FootprintTableSpan {
  readonly from: number;
  readonly to: number;
}

/** What the table counts of one bar: its footprint and each side's value in the units it counts. */
interface BarReading {
  readonly footprint: BarFootprint;
  readonly sides: FootprintBarSides;
}

/** Where a broker day's running delta stands once the bars read so far of it are added up. */
interface SessionSum {
  /** The broker day the sum counts, in seconds. */
  readonly dayStart: number;
  /** The sum since the day's first bar, or null while the day cannot be summed. */
  readonly delta: number | null;
}

/** One bar the walk has read: what it traded, the session sum it leaves and the total it carries on. */
interface WalkStep {
  readonly reading: BarReading | null;
  readonly session: SessionSum;
  readonly total: number | null;
}

/** What the bars before one column leave for it. */
interface CarriedFigures {
  /** What the bar just before this one traded, or null while it has no footprint. */
  readonly previousTotal: number | null;
  /** The delta of the day this bar falls in so far, or null while the day cannot be summed. */
  readonly sessionDelta: number | null;
}

/** The columns of `span`, one per bar it shows, clamped to the bars `source` holds. */
export function footprintTableColumns(source: FootprintTableSource, span: FootprintTableSpan): FootprintTableColumn[] {
  const shown = clampedSpan(source.bars, span);
  if (shown === null) {
    return [];
  }
  const columns: FootprintTableColumn[] = [];
  let previousTotal: number | null = null;
  let session: SessionSum | null = null;
  for (let index = readingStartIndex(source, shown.from); index <= shown.to; index += 1) {
    const bar = source.bars[index];
    if (bar === undefined) {
      break;
    }
    const step = walkBar(source, bar, barBefore(source.bars, index), session);
    if (index >= shown.from) {
      const carried: CarriedFigures = { previousTotal, sessionDelta: step.session.delta };
      columns.push({
        index,
        cells: step.reading === null ? null : footprintTableCells(step.reading, bar, source.priceDigits, carried),
      });
    }
    previousTotal = step.total;
    session = step.session;
  }
  return columns;
}

/** The bars the span shows, clamped to the bars there are, or nothing while it shows none of them. */
function clampedSpan(bars: readonly RenderBar[], span: FootprintTableSpan): FootprintTableSpan | null {
  const from = Math.max(0, span.from);
  const to = Math.min(bars.length - 1, span.to);
  return to < from ? null : { from, to };
}

/** The bar before `index`, which no bar stands before at the start of the series. */
function barBefore(bars: readonly RenderBar[], index: number): RenderBar | undefined {
  return index === 0 ? undefined : bars[index - 1];
}

/**
 * The first bar the walk reads: the first bar of the day the bar at `first` falls in, so the session sum starts
 * whole, and never past the bar before `first`, which the span's first change is measured from.
 */
function readingStartIndex(source: FootprintTableSource, first: number): number {
  return Math.max(0, Math.min(dayOpeningIndex(source, first), first - 1));
}

/**
 * The first bar of the day the bar at `first` falls in, which is `first` itself while every bar is its own session:
 * the walk stops at the first bar of the day, or at the first bar there is.
 */
function dayOpeningIndex(source: FootprintTableSource, first: number): number {
  const openingBar = source.bars[first];
  if (openingBar === undefined || barOwnsSession(source.intervalSeconds)) {
    return first;
  }
  const dayStart = brokerDayStartSeconds(openingBar.time);
  let opening = first;
  while (opening > 0) {
    const before = source.bars[opening - 1];
    if (before === undefined || brokerDayStartSeconds(before.time) !== dayStart) {
      break;
    }
    opening -= 1;
  }
  return opening;
}

/** Whether a bar is a whole session of its own, as an interval of a day or more makes it. */
function barOwnsSession(intervalSeconds: number): boolean {
  return intervalSeconds >= SECONDS_PER_DAY;
}

/** One bar's footprint and the values of its sides, or nothing while the bar has no footprint. */
function readBar(source: FootprintTableSource, bar: RenderBar): BarReading | null {
  const footprint = source.footprintOf(bar.time);
  if (footprint === undefined) {
    return null;
  }
  return { footprint, sides: footprintBarSides(footprint, source.values) };
}

/** What one bar traded on both sides, or nothing while it has no footprint. */
function readingTotal(reading: BarReading | null): number | null {
  return reading === null ? null : reading.sides.buy + reading.sides.sell;
}

/** Rounds a figure to the decimals volumes are carried in, so the remainder an addition leaves reads as nothing. */
function roundedVolume(value: number): number {
  const rounded = Number(value.toFixed(VOLUME_DECIMALS));
  return rounded === 0 ? 0 : rounded;
}

/** How much more one side took than the other, rounded the way every delta of the table is. */
function sidesDelta(buy: number, sell: number): number {
  return roundedVolume(buy - sell);
}

/** How much more one bar's buy side took than its sell side, or nothing while it has no footprint. */
function readingDelta(reading: BarReading | null): number | null {
  return reading === null ? null : sidesDelta(reading.sides.buy, reading.sides.sell);
}

/** Reads one bar: its own figures, and the session sum the bars read so far carry on with. */
function walkBar(
  source: FootprintTableSource,
  bar: RenderBar,
  previousBar: RenderBar | undefined,
  session: SessionSum | null,
): WalkStep {
  const reading = readBar(source, bar);
  const stepped = advanceSession(session, bar, readingDelta(reading), previousBar, source.intervalSeconds);
  return { reading, session: stepped, total: readingTotal(reading) };
}

/** The day's sum after one more bar of it, which a bar without a footprint ends for the rest of the day. */
function summedDelta(running: number | null, barDelta: number | null): number | null {
  if (running === null || barDelta === null) {
    return null;
  }
  return roundedVolume(running + barDelta);
}

/**
 * Where the day's session sum stands after `bar`, whose delta is `barDelta`, with `previousBar` standing before it.
 * Every bar is its own session while an interval spans a day or more. A day of shorter bars is summed only when a bar
 * of an earlier day stands before its first bar, since a day cut by the start of the loaded bars may be missing bars.
 */
function advanceSession(
  state: SessionSum | null,
  bar: RenderBar,
  barDelta: number | null,
  previousBar: RenderBar | undefined,
  intervalSeconds: number,
): SessionSum {
  const dayStart = brokerDayStartSeconds(bar.time);
  if (barOwnsSession(intervalSeconds)) {
    return { dayStart, delta: barDelta };
  }
  if (state !== null && state.dayStart === dayStart) {
    return { dayStart, delta: summedDelta(state.delta, barDelta) };
  }
  const dayStartKnown = previousBar !== undefined && brokerDayStartSeconds(previousBar.time) < dayStart;
  return { dayStart, delta: dayStartKnown ? barDelta : null };
}

/** The cells of one bar that traded a footprint, one per row of the summary table. */
function footprintTableCells(
  reading: BarReading,
  bar: RenderBar,
  priceDigits: number,
  carried: CarriedFigures,
): Readonly<Record<FootprintTableRow, FootprintTableCell>> {
  const { buy, sell } = reading.sides;
  const total = buy + sell;
  const delta = sidesDelta(buy, sell);
  return {
    volume: toneCell(footprintVolumeText(total), 'neutral'),
    volumeChange: changeCell(total, carried.previousTotal),
    buy: toneCell(footprintVolumeText(buy), 'up'),
    buyShare: shareCell(buy, total, 'up'),
    sell: toneCell(footprintVolumeText(sell), 'down'),
    sellShare: shareCell(sell, total, 'down'),
    delta: signedCell(delta),
    deltaShare: shareCell(delta, total, signedTone(delta)),
    sessionDelta: signedCell(carried.sessionDelta),
    poc: toneCell(pocText(reading.footprint, priceDigits), 'neutral'),
    range: toneCell(rangeText(bar, priceDigits), 'neutral'),
  };
}

/** A cell of a text written the way `tone` names. */
function toneCell(text: string, tone: CellTone): FootprintTableCell {
  return { text, tone };
}

/** The cell of a figure the table cannot show. */
function emptyCell(): FootprintTableCell {
  return toneCell(EMPTY_TEXT, 'neutral');
}

/** The direction a figure points: up above zero, down below zero and none on zero. */
function signedTone(value: number): CellTone {
  if (value > 0) {
    return 'up';
  }
  if (value < 0) {
    return 'down';
  }
  return 'neutral';
}

/** A figure the table signs one way or the other, or a dash while it cannot show it. */
function signedCell(value: number | null): FootprintTableCell {
  if (value === null) {
    return emptyCell();
  }
  return toneCell(footprintSignedText(value), signedTone(value));
}

/** The sign a share carries: a minus while it is negative and nothing while it is positive. */
function shareSign(rounded: number): string {
  return rounded < 0 ? MINUS_SIGN : '';
}

/** The sign a figure that points either way carries: a plus while it is positive and a minus while it is negative. */
function signedSign(rounded: number): string {
  return rounded < 0 ? MINUS_SIGN : PLUS_SIGN;
}

/**
 * A percentage with one decimal, signed the way `signOf` signs the rounded figure; a figure that rounds to nothing
 * carries no sign at all.
 */
function percentText(percent: number, signOf: (rounded: number) => string): string {
  const rounded = Number(percent.toFixed(SHARE_DIGITS));
  if (rounded === 0) {
    return ZERO_PERCENT_TEXT;
  }
  return `${signOf(rounded)}${Math.abs(rounded).toFixed(SHARE_DIGITS)}${PERCENT_SUFFIX}`;
}

/** The cell of one side's share of the bar, or a dash while the bar traded nothing. */
function shareCell(value: number, total: number, tone: CellTone): FootprintTableCell {
  if (total === 0) {
    return emptyCell();
  }
  return toneCell(percentText((value / total) * PERCENT, shareSign), tone);
}

/** The cell of how much the bar's total changed since the bar before it, or a dash while that one is unknown. */
function changeCell(total: number, previousTotal: number | null): FootprintTableCell {
  if (previousTotal === null || previousTotal === 0) {
    return emptyCell();
  }
  const change = ((total - previousTotal) / previousTotal) * PERCENT;
  return toneCell(percentText(change, signedSign), signedTone(change));
}

/** The price the POC sits at: the middle of the range its row spans, or a dash while no row carries its number. */
function pocText(footprint: BarFootprint, priceDigits: number): string {
  const pocRowNumber = footprint.poc;
  if (pocRowNumber === null) {
    return EMPTY_TEXT;
  }
  const pocRow = footprint.rows.find((row) => row.row === pocRowNumber);
  if (pocRow === undefined) {
    return EMPTY_TEXT;
  }
  return ((pocRow.downPrice + pocRow.upPrice) / ROW_BOUNDS).toFixed(priceDigits);
}

/** The span of prices the bar itself covers. */
function rangeText(bar: RenderBar, priceDigits: number): string {
  return (bar.high - bar.low).toFixed(priceDigits);
}
