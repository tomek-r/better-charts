import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame, IndicatorPlot } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from '../barByBarIndicator';
import { linePlotSetting, numberSetting } from '../indicatorSettingValues';

/** The stored ids of the inputs naming the starting step, the step added per bar and its ceiling. */
export const START_INPUT = 'start';
export const INCREMENT_INPUT = 'increment';
export const MAXIMUM_INPUT = 'maximum';

export const DEFAULT_START = 0.02;
export const DEFAULT_INCREMENT = 0.02;
export const DEFAULT_MAXIMUM = 0.2;

export const PLOT_STYLE = 'plot';
export const DEFAULT_COLOR = '#2962FF';

const PLOT_TITLE = 'SAR';
const PLOT_WIDTH = 1;
/** The bars the stop needs before the acceleration it reports has settled. */
const SAR_WARMUP_BARS = 10;

/** The three numbers the stop moves on: where its step starts, how fast it grows and how far it may grow. */
interface SarInputs {
  readonly start: number;
  readonly increment: number;
  readonly maximum: number;
}

const DEFAULT_INPUTS: SarInputs = {
  start: DEFAULT_START,
  increment: DEFAULT_INCREMENT,
  maximum: DEFAULT_MAXIMUM,
};

function sarInputsOf(settings: SettingValues): SarInputs {
  return {
    start: numberSetting(settings, START_INPUT, DEFAULT_START),
    increment: numberSetting(settings, INCREMENT_INPUT, DEFAULT_INCREMENT),
    maximum: numberSetting(settings, MAXIMUM_INPUT, DEFAULT_MAXIMUM),
  };
}

/** The side of the price the stop sits on: under the price while the trend is up, over it while it is down. */
type SarDirection = 'up' | 'down';

/** The prices of one bar that the stop clamps against and the next initial trend reads. */
interface SarBar {
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/**
 * The running stop: nothing until the second bar picks a direction, then the point it plots together with the
 * extreme it chases, the step it advances by and the side of the price it sits on.
 */
type SarRun =
  | { readonly kind: 'unset' }
  | {
      readonly kind: 'running';
      readonly value: number;
      readonly extreme: number;
      readonly acceleration: number;
      readonly direction: SarDirection;
    };

/** The branch of the state that already has a stop to advance. */
type RunningSar = Extract<SarRun, { readonly kind: 'running' }>;

/** Everything the next bar reads: the stop so far, the bar before it and the bar before that. */
interface SarState {
  readonly run: SarRun;
  readonly last: SarBar | null;
  readonly prior: SarBar | null;
}

const UNSET_SAR: SarState = { run: { kind: 'unset' }, last: null, prior: null };

/** The bar being framed and what the stop advances with. */
interface SarAdvance {
  readonly bar: RenderBar;
  readonly last: SarBar;
  readonly prior: SarBar | null;
  readonly inputs: SarInputs;
}

/** The stop one bar plots and the state the bar after it starts from. */
interface SarStep {
  readonly value: number | null;
  readonly state: SarState;
}

function barPrices(bar: RenderBar): SarBar {
  return { high: bar.high, low: bar.low, close: bar.close };
}

/** The second bar's trend: it closes above the one before it, so the stop starts under the price, or over it. */
function initialRun(advance: SarAdvance): RunningSar {
  const { bar, last, inputs } = advance;
  const rising = bar.close > last.close;
  return {
    kind: 'running',
    value: rising ? last.low : last.high,
    extreme: rising ? bar.high : bar.low,
    acceleration: inputs.start,
    direction: rising ? 'up' : 'down',
  };
}

/** A reversal: the stop jumps to the extreme the old trend reached and the new trend starts from the bar. */
function reversedRun(stop: number, extreme: number, direction: SarDirection, inputs: SarInputs): RunningSar {
  return { kind: 'running', value: stop, extreme, acceleration: inputs.start, direction };
}

/** The stop at `stop`, the bar having stretched the extreme it chases and so grown the step it moves by. */
function stretchedRun(run: RunningSar, stop: number, extreme: number, inputs: SarInputs): RunningSar {
  return {
    kind: 'running',
    value: stop,
    extreme,
    acceleration: Math.min(run.acceleration + inputs.increment, inputs.maximum),
    direction: run.direction,
  };
}

/** The stop at `stop`, with the extreme and the step it moves by left where they were. */
function heldRun(run: RunningSar, stop: number): RunningSar {
  return { ...run, value: stop };
}

/** One bar of an uptrend: the stop trails under the two lows before it and turns once the bar breaks them. */
function uptrendRun(run: RunningSar, advance: SarAdvance, stop: number): RunningSar {
  const { bar, last, prior, inputs } = advance;
  const clamped = Math.min(stop, last.low, prior === null ? last.low : prior.low);
  if (bar.low < clamped) {
    return reversedRun(run.extreme, bar.low, 'down', inputs);
  }
  return bar.high > run.extreme ? stretchedRun(run, clamped, bar.high, inputs) : heldRun(run, clamped);
}

/** One bar of a downtrend: the stop trails over the two highs before it and turns once the bar breaks them. */
function downtrendRun(run: RunningSar, advance: SarAdvance, stop: number): RunningSar {
  const { bar, last, prior, inputs } = advance;
  const clamped = Math.max(stop, last.high, prior === null ? last.high : prior.high);
  if (bar.high > clamped) {
    return reversedRun(run.extreme, bar.high, 'up', inputs);
  }
  return bar.low < run.extreme ? stretchedRun(run, clamped, bar.low, inputs) : heldRun(run, clamped);
}

/** The stop the bar advances to: the first bar that has one picks a trend, every later bar trends from there. */
function nextRun(run: SarRun, advance: SarAdvance): RunningSar {
  if (run.kind === 'unset') {
    return initialRun(advance);
  }
  const advanced = run.value + run.acceleration * (run.extreme - run.value);
  if (run.direction === 'up') {
    return uptrendRun(run, advance, advanced);
  }
  return downtrendRun(run, advance, advanced);
}

/**
 * One bar of Wilder's parabolic stop. The first bar only seeds the bar whose close picks the first trend; every
 * bar after advances the stop toward the extreme it chases, and turns when the bar breaks through it.
 */
function sarStepOf(state: SarState, bar: RenderBar, inputs: SarInputs): SarStep {
  const carried: SarState = { run: state.run, last: barPrices(bar), prior: state.last };
  if (state.last === null) {
    return { value: null, state: carried };
  }
  const run = nextRun(state.run, { bar, last: state.last, prior: state.prior, inputs });
  return { value: run.value, state: { ...carried, run } };
}

/** The crosses the stop draws, breaking across the bars that have no stop to draw. */
function sarPlot(settings: SettingValues): IndicatorPlot {
  const look = { title: PLOT_TITLE, color: DEFAULT_COLOR, width: PLOT_WIDTH };
  return { ...linePlotSetting(settings, PLOT_STYLE, look), style: 'crosses', gaps: 'break' };
}

/**
 * Wilder's parabolic stop, which trails the price and jumps to the far side of it when the trend turns. The
 * state stays as of the last closed bar, so a tick draws its own stop without moving the extreme, the step or
 * the trend the next bar starts from.
 */
export class ParabolicSarIndicator extends BarByBarIndicator {
  private inputs: SarInputs = DEFAULT_INPUTS;
  private state: SarState = UNSET_SAR;

  warmupBars(_settings: SettingValues): number {
    return SAR_WARMUP_BARS;
  }

  protected reset(settings: SettingValues): void {
    this.inputs = sarInputsOf(settings);
    this.state = UNSET_SAR;
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    return [sarStepOf(this.state, bar, this.inputs).value];
  }

  /** A closed bar moves the stop on to the one the next bar clamps against. */
  protected commit(bar: RenderBar): void {
    this.state = sarStepOf(this.state, bar, this.inputs).state;
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return { plots: [sarPlot(settings)] };
  }
}
