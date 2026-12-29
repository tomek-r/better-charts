import type { RenderBar } from '../chart/engine/bars/renderBar';
import { sourceValue } from '../chart/engine/indicators/indicatorSource';
import {
  settingInput,
  type SettingInputDefinition,
  type SettingInputSource,
  type SettingValues,
} from '../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from './barByBarIndicator';
import { bollingerStatsOf, type BollingerStats } from './bollingerStats';
import { ClosedValueWindow, resolveWindowSettings, type WindowSettings } from './closedValueWindow';
import { lengthInput, sourceInput } from './indicatorInputs';
import { numberSetting } from './indicatorSettingValues';

/** The stored id of the input naming how many deviations the bands sit from the basis. */
export const MULT_INPUT = 'mult';
export const DEFAULT_LENGTH = 20;
export const DEFAULT_SOURCE: SettingInputSource = 'close';
export const DEFAULT_MULT = 2;

const DEFAULT_WINDOW_SETTINGS: WindowSettings = { length: DEFAULT_LENGTH, source: DEFAULT_SOURCE };
/** The values of a bar whose window is still filling: the plot breaks rather than drawing a number. */
const NO_VALUES = [null] as const;

/** A bar's own source value together with the Bollinger stats of the window that bar closes. */
export interface BollingerReading extends BollingerStats {
  readonly source: number;
}

/** What a bar measures off the window it closes: the one number it plots. */
type WindowMeasure = (reading: BollingerReading) => number;

/** The window an indicator reads from the settings: how far it spans, over which source, at which multiplier. */
interface BollingerWindowSettings extends WindowSettings {
  readonly mult: number;
}

function bollingerWindowOf(settings: SettingValues): BollingerWindowSettings {
  const window = resolveWindowSettings(settings, DEFAULT_WINDOW_SETTINGS);
  return { ...window, mult: numberSetting(settings, MULT_INPUT, DEFAULT_MULT) };
}

/** The three inputs every Bollinger-band measure asks for: the window, its source and its multiplier. */
export function bollingerInputs(): readonly SettingInputDefinition[] {
  return [
    lengthInput(DEFAULT_LENGTH),
    sourceInput(DEFAULT_SOURCE),
    settingInput('float', MULT_INPUT, 'StdDev', DEFAULT_MULT, { minValue: 0.001, maxValue: 50, step: 0.1 }),
  ];
}

/**
 * An indicator that reads a Bollinger window of its source: the newest `length` source values, and the
 * `mult` population deviations that measure its bands out from their mean. The state stays as of the last
 * closed bar, so a tick draws its own bar without entering the window the next one starts from.
 */
export abstract class BollingerWindowIndicator extends BarByBarIndicator {
  private source: SettingInputSource = DEFAULT_SOURCE;
  private mult = DEFAULT_MULT;
  private readonly window = new ClosedValueWindow();

  /** The bars of its own timeframe the window needs before its first value is right: the whole window. */
  warmupBars(settings: SettingValues): number {
    return resolveWindowSettings(settings, DEFAULT_WINDOW_SETTINGS).length;
  }

  protected reset(settings: SettingValues): void {
    const { length, source, mult } = bollingerWindowOf(settings);
    this.source = source;
    this.mult = mult;
    this.window.reset(length - 1);
  }

  /** A closed bar joins the window; the bar a tick redraws never does. */
  protected commit(bar: RenderBar): void {
    this.window.push(sourceValue(bar, this.source));
  }

  /** What a bar plots: `measure` applied to the window it closes, or nothing while that window is filling. */
  protected measuredAt(bar: RenderBar, measure: WindowMeasure): readonly (number | null)[] {
    const reading = this.readingAt(bar);
    return reading === null ? NO_VALUES : [measure(reading)];
  }

  /** A bar's source value with the stats of the window it closes, or nothing until that window is full. */
  protected readingAt(bar: RenderBar): BollingerReading | null {
    if (!this.window.isFull()) {
      return null;
    }
    const source = sourceValue(bar, this.source);
    return { source, ...bollingerStatsOf([...this.window.values(), source], this.mult) };
  }
}
