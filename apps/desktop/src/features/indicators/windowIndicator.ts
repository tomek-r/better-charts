import type { RenderBar } from '../chart/engine/bars/renderBar';
import { sourceValue } from '../chart/engine/indicators/indicatorSource';
import type { SettingInputSource, SettingValues } from '../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from './barByBarIndicator';
import { ClosedValueWindow, resolveWindowSettings, type WindowSettings } from './closedValueWindow';

/** The source a tick reads before any load has read the settings: the close every window indicator starts on. */
const INITIAL_SOURCE: SettingInputSource = 'close';
/** The one plot of a bar whose window is still filling: the line breaks rather than draw a number. */
const NO_VALUES = [null] as const;

/**
 * An indicator that measures the newest `length` source values of its bars, held as of the last closed bar: the
 * window, the source it reads and the walk that fills them live here once, so a subclass only names the settings
 * its window falls back to and turns the values the window closes on into the numbers it plots.
 */
export abstract class WindowIndicator extends BarByBarIndicator {
  protected readonly window = new ClosedValueWindow();
  protected source: SettingInputSource = INITIAL_SOURCE;

  /** The length and the source the window reads when the settings hold neither of them. */
  protected abstract readonly defaults: WindowSettings;

  /** The bars of its own timeframe a first value is right after: the whole window it has to close on. */
  warmupBars(settings: SettingValues): number {
    return resolveWindowSettings(settings, this.defaults).length;
  }

  protected reset(settings: SettingValues): void {
    const { length, source } = resolveWindowSettings(settings, this.defaults);
    this.source = source;
    this.window.reset(length - 1);
  }

  /** A bar that closed joins the window with its source value; the bar a tick redraws never does. */
  protected commit(bar: RenderBar): void {
    this.window.push(sourceValue(bar, this.source));
  }

  /** The closed values the window holds with the bar's own on top, or nothing while the window is still filling. */
  protected windowValuesAt(bar: RenderBar): number[] | null {
    if (!this.window.isFull()) {
      return null;
    }
    return [...this.window.values(), sourceValue(bar, this.source)];
  }

  /** The number a bar plots, measured from the values its window closes on. */
  protected abstract measure(values: readonly number[]): number;

  /** One plot of the number the window closes on, which breaks while the window is still filling. */
  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    const values = this.windowValuesAt(bar);
    if (values === null) {
      return NO_VALUES;
    }
    return [this.measure(values)];
  }
}
