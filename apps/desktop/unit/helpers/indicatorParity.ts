import { expect } from 'vitest';
import type { RenderBar } from '../../src/features/chart/engine/bars/renderBar';
import type { ChartIndicator } from '../../src/features/chart/engine/indicators/indicatorContract';
import type { SettingValues } from '../../src/features/chart/engine/settings/settingInputs';

/** A tick of the forming bar that stretches it far past every price around it. */
function stretchedBar(bar: RenderBar): RenderBar {
  return { ...bar, high: bar.high * 2, low: bar.low / 2, close: bar.close * 2 };
}

/**
 * A tick of the forming bar must not reach the state the next bar builds on: an indicator that ticked its
 * forming bar and then saw it close has to draw what a fresh load of the same bars draws.
 */
export function expectLiveTicksMatchLoad(
  create: () => ChartIndicator,
  bars: readonly RenderBar[],
  settings: SettingValues,
): void {
  const loaded = create().load(bars, settings, 'M1');
  const live = create();
  live.load(bars.slice(0, -1), settings, 'M1');
  const formingIndex = bars.length - 2;
  const forming = bars[formingIndex];

  const ticked = live.update(stretchedBar(forming), settings);
  expect(ticked.bars.map((frameBar) => frameBar.confirmed)).toEqual([false]);

  const settled = live.update(forming, settings);
  expect(settled.bars.map((frameBar) => frameBar.values)).toEqual([loaded.bars[formingIndex].values]);

  const closed = live.update(bars[formingIndex + 1], settings);
  expect(closed.bars.map((frameBar) => frameBar.confirmed)).toEqual([true, false]);
  expect(closed.bars.map((frameBar) => frameBar.values)).toEqual([
    loaded.bars[formingIndex].values,
    loaded.bars[formingIndex + 1].values,
  ]);
}
