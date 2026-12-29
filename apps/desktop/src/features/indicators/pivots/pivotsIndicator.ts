import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from '../barByBarIndicator';
import { linePlotSetting, stringSetting } from '../indicatorSettingValues';
import { PeriodOhlcTracker, periodAnchorOf, type PeriodAnchor, type PeriodOhlc } from '../periodAnchor';

export const KIND_INPUT = 'kind';
export const TIMEFRAME_INPUT = 'timeframe';
export const DEFAULT_TIMEFRAME: PeriodAnchor = 'day';

/** The kinds of pivot level the Type input offers. */
export type PivotKind = 'traditional' | 'fibonacci' | 'camarilla';
export const DEFAULT_KIND: PivotKind = 'traditional';

/** The seven lines a prior period projects, in the order the frame draws and the Style tab lists them. */
export const PIVOT_LINES = [
  { id: 'p', title: 'P', color: '#FB8C00' },
  { id: 'r1', title: 'R1', color: '#F23645' },
  { id: 's1', title: 'S1', color: '#089981' },
  { id: 'r2', title: 'R2', color: '#F23645' },
  { id: 's2', title: 'S2', color: '#089981' },
  { id: 'r3', title: 'R3', color: '#F23645' },
  { id: 's3', title: 'S3', color: '#089981' },
] as const;

const PLOT_WIDTH = 1;
const PIVOT_DIVISOR = 3;
/** The retracement steps the Fibonacci levels sit at, with the pivot and the whole range on either side. */
const FIBONACCI_FIRST = 0.382;
const FIBONACCI_SECOND = 0.618;
/** The Camarilla steps are fractions of the range weighed by this, counted from the prior close. */
const CAMARILLA_BASE = 1.1;
const CAMARILLA_FIRST = CAMARILLA_BASE / 12;
const CAMARILLA_SECOND = CAMARILLA_BASE / 6;
const CAMARILLA_THIRD = CAMARILLA_BASE / 4;
const NO_VALUES = [null, null, null, null, null, null, null] as const;

/** The kind the Type input names, and the traditional one for a stored value that names no kind. */
function kindOf(settings: SettingValues): PivotKind {
  const stored = stringSetting(settings, KIND_INPUT, DEFAULT_KIND);
  if (stored === 'traditional' || stored === 'fibonacci' || stored === 'camarilla') {
    return stored;
  }
  return DEFAULT_KIND;
}

/** The seven lines as the frame draws them: a level steps across a bar rather than sloping to the next. */
function pivotPlots(settings: SettingValues): readonly IndicatorPlot[] {
  return PIVOT_LINES.map((level): IndicatorPlot => ({
    ...linePlotSetting(settings, level.id, { title: level.title, color: level.color, width: PLOT_WIDTH }),
    style: 'stepline',
  }));
}

/**
 * The seven levels a prior period projects onto the one after it: the pivot in the middle with three
 * resistances above it and three supports below it, in the steps the kind names.
 */
function pivotLevelsOf(prior: PeriodOhlc, kind: PivotKind): readonly number[] {
  const range = prior.high - prior.low;
  const pivot = (prior.high + prior.low + prior.close) / PIVOT_DIVISOR;
  if (kind === 'fibonacci') {
    const first = range * FIBONACCI_FIRST;
    const second = range * FIBONACCI_SECOND;
    return [pivot, pivot + first, pivot - first, pivot + second, pivot - second, pivot + range, pivot - range];
  }
  if (kind === 'camarilla') {
    const close = prior.close;
    const first = range * CAMARILLA_FIRST;
    const second = range * CAMARILLA_SECOND;
    const third = range * CAMARILLA_THIRD;
    return [pivot, close + first, close - first, close + second, close - second, close + third, close - third];
  }
  const middle = 2 * pivot;
  return [
    pivot,
    middle - prior.low,
    middle - prior.high,
    pivot + range,
    pivot - range,
    prior.high + 2 * (pivot - prior.low),
    prior.low - 2 * (prior.high - pivot),
  ];
}

/**
 * Pivot Points Standard: seven levels over the period the chart is in, projected from the high, low and
 * close of the period before it.
 */
export class PivotsIndicator extends BarByBarIndicator {
  private readonly tracker = new PeriodOhlcTracker();
  private kind: PivotKind = DEFAULT_KIND;

  /** The levels of a period come from the period before it, so the series' first period draws none. */
  warmupBars(): number {
    return 0;
  }

  protected reset(settings: SettingValues): void {
    const timeframe = stringSetting(settings, TIMEFRAME_INPUT, DEFAULT_TIMEFRAME);
    this.tracker.reset(periodAnchorOf(timeframe, DEFAULT_TIMEFRAME));
    this.kind = kindOf(settings);
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    const prior = this.tracker.priorAt(bar);
    if (prior === null) {
      return NO_VALUES;
    }
    return pivotLevelsOf(prior, this.kind);
  }

  protected commit(bar: RenderBar): void {
    this.tracker.commit(bar);
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return { plots: pivotPlots(settings) };
  }
}
