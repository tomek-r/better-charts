import type { RenderBar } from '../chart/engine/bars/renderBar';
import { sourceValue } from '../chart/engine/indicators/indicatorSource';
import { ClosedValueWindowIndicator } from './closedValueWindowIndicator';

/** The one plot of a bar whose window is still filling: the line breaks rather than draw a number. */
const NO_VALUES = [null] as const;

/**
 * An indicator that plots one number per bar, measured from the newest `length` source values of its bars as of
 * the last closed bar: a subclass names the settings its window falls back to and turns the values the window
 * closes on into the number it plots.
 */
export abstract class WindowIndicator extends ClosedValueWindowIndicator {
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
