import type { RenderBar } from '../chart/engine/bars/renderBar';
import type { SettingValues } from '../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from './barByBarIndicator';
import { LENGTH_INPUT } from './indicatorInputs';
import { numberSetting } from './indicatorSettingValues';
import { ClosedHighLowWindow, type ClosedHighLowRange } from './rollingExtrema';

/**
 * An indicator that measures every bar inside the highest high and the lowest low of the newest `length`
 * bars. The span stays as of the last closed bar, so a tick reads its own bar without moving it on, and a
 * subclass only names the length its span falls back to and turns the range it reads into the numbers it
 * plots.
 */
export abstract class HighLowRangeIndicator extends BarByBarIndicator {
  private readonly range = new ClosedHighLowWindow();

  /** The length the span falls back to when the settings hold none. */
  protected abstract readonly defaultLength: number;

  /** The values a bar plots while the span is still filling: the plots break rather than draw a number. */
  protected abstract readonly emptyValues: readonly (number | null)[];

  /** The bars of its own timeframe a first value is right after: the whole span the length names. */
  warmupBars(settings: SettingValues): number {
    return numberSetting(settings, LENGTH_INPUT, this.defaultLength);
  }

  protected reset(settings: SettingValues): void {
    this.range.reset(this.warmupBars(settings));
  }

  /** A bar that closed joins the span; the bar a tick redraws never does. */
  protected commit(bar: RenderBar): void {
    this.range.push(bar);
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    const range = this.range.rangeWith(bar);
    return range === null ? this.emptyValues : this.valuesFromRange(bar, range);
  }

  /** The numbers a bar plots, measured from the range its own bar and the closed span reach. */
  protected abstract valuesFromRange(bar: RenderBar, range: ClosedHighLowRange): readonly (number | null)[];
}
