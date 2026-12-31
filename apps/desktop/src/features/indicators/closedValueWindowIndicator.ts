import type { RenderBar } from '../chart/engine/bars/renderBar';
import { sourceValue } from '../chart/engine/indicators/indicatorSource';
import type { SettingInputSource, SettingValues } from '../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from './barByBarIndicator';
import { ClosedValueWindow, resolveWindowSettings, type WindowSettings } from './closedValueWindow';

/** The source a tick reads before any load has read the settings: the close every window indicator starts on. */
const INITIAL_SOURCE: SettingInputSource = 'close';

/**
 * An indicator whose state is the newest `length` source values of its bars, held as of the last closed bar:
 * the window, the source it reads and the walk that fills them live here once, so a subclass only names the
 * settings its window falls back to.
 */
export abstract class ClosedValueWindowIndicator extends BarByBarIndicator {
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
}
