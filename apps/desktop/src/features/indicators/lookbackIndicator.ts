import type { RenderBar } from '../chart/engine/bars/renderBar';
import type { IndicatorFrame } from '../chart/engine/indicators/indicatorFrame';
import { sourceValue } from '../chart/engine/indicators/indicatorSource';
import type { SettingInputSource, SettingValues } from '../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from './barByBarIndicator';
import { ClosedValueWindow, resolveWindowSettings, type WindowSettings } from './closedValueWindow';
import { linePlotSetting } from './indicatorSettingValues';
import { zeroLevel } from './oscillatorBands';

/** The source a lookback reads when the settings hold none: the close every window indicator starts on. */
export const LOOKBACK_SOURCE: SettingInputSource = 'close';
/** The values of a bar whose lookback is still filling: the plot breaks rather than drawing a number. */
const NO_VALUES = [null] as const;
const PLOT_WIDTH = 1;

/** A bar's own source value beside the same source `length` bars before it. */
export interface LookbackReading {
  readonly value: number;
  readonly previous: number;
}

/** The one line a lookback oscillator draws, as the style row the settings form and the plot both read. */
export interface LookbackLine {
  readonly id: string;
  readonly title: string;
  readonly color: string;
}

/** Everything one lookback oscillator is made of: how far back it reaches, what it reads and how it is drawn. */
export interface LookbackOscillatorOptions {
  /** The bars back the lookback reaches when the settings hold no length. */
  readonly defaultLength: number;
  readonly line: LookbackLine;
  /** The decimals its values are written with; omitted uses the chart's price precision. */
  readonly precision?: number;
  /** What the bar plots, from its source value and the one the lookback found before it. */
  readonly measure: (reading: LookbackReading) => number;
}

/**
 * An indicator that measures a bar against the same source value `length` bars before it.
 *
 * The window holds the `length` closed values before the forming bar, so its oldest is the one the bar is
 * measured against, and only a bar that closed enters it: a tick reads its own bar without moving the window
 * on. A subclass only turns the pair of values into the number it plots.
 */
export abstract class LookbackIndicator extends BarByBarIndicator {
  private readonly window = new ClosedValueWindow();
  private source: SettingInputSource = LOOKBACK_SOURCE;

  /** The bars back the lookback reaches when the settings hold no length. */
  protected abstract readonly defaultLength: number;

  /** What the bar plots, from its source value and the one the lookback found `length` bars before it. */
  protected abstract measuredOf(reading: LookbackReading): number;

  /** The bars of its own timeframe a first value is right after: the closed lookback and the bar read on it. */
  warmupBars(settings: SettingValues): number {
    return resolveWindowSettings(settings, this.windowDefaults).length + 1;
  }

  protected reset(settings: SettingValues): void {
    const { length, source } = resolveWindowSettings(settings, this.windowDefaults);
    this.source = source;
    this.window.reset(length);
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    const reading = this.readingAt(bar);
    if (reading === null) {
      return NO_VALUES;
    }
    return [this.measuredOf(reading)];
  }

  /** Moves a bar that closed into the lookback, dropping the oldest value it held. */
  protected commit(bar: RenderBar): void {
    this.window.push(sourceValue(bar, this.source));
  }

  /** The defaults a lookback falls back to: the length the indicator names, over the source it starts on. */
  private get windowDefaults(): WindowSettings {
    return { length: this.defaultLength, source: LOOKBACK_SOURCE };
  }

  /** The bar's source value beside the one behind the lookback, or nothing while the lookback is filling. */
  private readingAt(bar: RenderBar): LookbackReading | null {
    if (!this.window.isFull()) {
      return null;
    }
    return { value: sourceValue(bar, this.source), previous: this.window.values()[0] };
  }
}

/**
 * One lookback oscillator: a lookback indicator that plots its measure as a single line over the zero level it
 * reads the measure around, with the length and the source the settings name.
 */
export function lookbackOscillator(options: LookbackOscillatorOptions): new () => LookbackIndicator {
  return class LookbackOscillator extends LookbackIndicator {
    protected readonly defaultLength: number = options.defaultLength;

    protected measuredOf(reading: LookbackReading): number {
      return options.measure(reading);
    }

    protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
      const line = { title: options.line.title, color: options.line.color, width: PLOT_WIDTH };
      return {
        plots: [linePlotSetting(settings, options.line.id, line)],
        levels: zeroLevel(settings),
        precision: options.precision,
      };
    }
  };
}
