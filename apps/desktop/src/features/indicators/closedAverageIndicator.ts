// Every module states its own imports, so this block is a deliberately independent copy.
// jscpd:ignore-start
import type { RenderBar } from '../chart/engine/bars/renderBar';
import type { IndicatorFrame } from '../chart/engine/indicators/indicatorFrame';
import { sourceValue } from '../chart/engine/indicators/indicatorSource';
import type { SettingInputSource, SettingValues } from '../chart/engine/settings/settingInputs';
import { BarByBarIndicator } from './barByBarIndicator';
import type { ChartIndicatorPlugin } from './chartIndicatorPlugin';
import type { ClosedAverage } from './closedAverage';
import { resolveWindowSettings } from './closedValueWindow';
import { lengthInput, lineStyle, sourceInput } from './indicatorInputs';
import { linePlotSetting } from './indicatorSettingValues';
import {
  DEFAULT_COLOR,
  DEFAULT_LENGTH,
  DEFAULT_SOURCE,
  DEFAULT_WIDTH,
  PLOT_STYLE,
  WINDOW_DEFAULTS,
} from './movingAverageDefaults';
// jscpd:ignore-end

/**
 * An indicator drawing one moving average of its source. SMA and EMA differ only in the average they
 * build, so the walk over the bars lives here once: `valuesAt` draws the forming bar on top of the
 * average's state, and only `commit`, for a bar that closed, moves the average on.
 */
export abstract class ClosedAverageIndicator extends BarByBarIndicator {
  private source: SettingInputSource = DEFAULT_SOURCE;
  // The average a tick draws with before a load has read the settings. Building it here is safe
  // because `averageOf` holds no state: it makes a fresh average of a given length and nothing else.
  private average: ClosedAverage = this.averageOf(DEFAULT_LENGTH);

  /** The average this indicator draws, started over from `length` on every load. */
  protected abstract averageOf(length: number): ClosedAverage;

  /** The bars of its own timeframe the average needs before its first value is right, for its stored length. */
  warmupBars(settings: SettingValues): number {
    return this.warmupFor(resolveWindowSettings(settings, WINDOW_DEFAULTS).length);
  }

  /** The lookback an average of `length` needs: a simple one knows its first value once the window is full. */
  protected warmupFor(length: number): number {
    return length;
  }

  protected reset(settings: SettingValues): void {
    const { length, source } = resolveWindowSettings(settings, WINDOW_DEFAULTS);
    this.source = source;
    this.average = this.averageOf(length);
  }

  protected valuesAt(bar: RenderBar): readonly (number | null)[] {
    return [this.average.valueWith(sourceValue(bar, this.source))];
  }

  protected commit(bar: RenderBar): void {
    this.average.commit(sourceValue(bar, this.source));
  }
}

/**
 * One moving-average indicator: the average it builds at a length, the title its plot carries and how
 * many bars that average needs before its first value is right (its own length unless warmupOf says otherwise).
 */
export function movingAverageIndicator(
  averageOf: (length: number) => ClosedAverage,
  plotTitle: string,
  warmupOf?: (length: number) => number,
): new () => ClosedAverageIndicator {
  return class MovingAverageIndicator extends ClosedAverageIndicator {
    protected averageOf(length: number): ClosedAverage {
      return averageOf(length);
    }

    protected warmupFor(length: number): number {
      return warmupOf === undefined ? length : warmupOf(length);
    }

    protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
      return {
        plots: [
          linePlotSetting(settings, PLOT_STYLE, { title: plotTitle, color: DEFAULT_COLOR, width: DEFAULT_WIDTH }),
        ],
      };
    }
  };
}

/** One moving-average plugin: the shared overlay pane, length and source inputs and line style. */
export function movingAveragePlugin<Id extends string>(options: {
  readonly id: Id;
  readonly title: string;
  readonly shortTitle: string;
  /** The style row's title, which the SMA words MA where its plot reads SMA. */
  readonly styleTitle: string;
  readonly indicatorClass: new () => ClosedAverageIndicator;
}): ChartIndicatorPlugin<Id> {
  return {
    id: options.id,
    title: options.title,
    shortTitle: options.shortTitle,
    pane: 'overlay',
    inputs: [lengthInput(DEFAULT_LENGTH), sourceInput(DEFAULT_SOURCE)],
    styles: [lineStyle(PLOT_STYLE, options.styleTitle, DEFAULT_COLOR)],
    indicatorClass: options.indicatorClass,
  };
}
