import type { RenderBar } from '../../chart/engine/bars/renderBar';
import type { IndicatorFrame } from '../../chart/engine/indicators/indicatorFrame';
import type { SettingValues } from '../../chart/engine/settings/settingInputs';
import { channelFrame } from '../channelBandStyle';
import { HighLowRangeIndicator } from '../highLowRangeIndicator';
import type { ClosedHighLowRange } from '../rollingExtrema';

export const DEFAULT_LENGTH = 20;

/** The values of a bar whose window is still filling: the plots break rather than draw a number. */
const NO_VALUES = [null, null, null] as const;

/**
 * The highest high and the lowest low of the newest `length` bars, and the basis halfway between them. Each
 * extremum sits in a window of the `length - 1` closed bars before the one being framed, so a tick reads its
 * own bar and leaves that window alone.
 */
export class DonchianIndicator extends HighLowRangeIndicator {
  protected readonly defaultLength: number = DEFAULT_LENGTH;
  protected readonly emptyValues: readonly (number | null)[] = NO_VALUES;

  protected valuesFromRange(_bar: RenderBar, range: ClosedHighLowRange): readonly (number | null)[] {
    return [(range.high + range.low) / 2, range.high, range.low];
  }

  protected frameStyle(settings: SettingValues): Omit<IndicatorFrame, 'bars'> {
    return channelFrame(settings);
  }
}
