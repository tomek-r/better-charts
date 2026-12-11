import { expect, test } from '@playwright/test';
import type { SeriesAttachedParameter, Time } from 'lightweight-charts';
import type { BaselineAppearance } from '../src/features/chart/engine/barStyle/barStyleAppearance';
import { BaselineLevel } from '../src/features/chart/engine/barStyle/baselineLevel';

/**
 * The baseline level only moves on its share of the range (base level) and its fallback price source,
 * so a colour or width edit must not ask for a repaint.
 */

const BASELINE: BaselineAppearance = {
  style: 'baseline',
  priceSource: 'close',
  baseLevel: 50,
  topLine: '#26a69a',
  topFill: '#26a69a47',
  bottomLine: '#ef5350',
  bottomFill: '#ef535047',
  lineWidth: 2,
};

/** An attached baseline level, with the number of repaints it has asked for since attaching. */
function attachedLevel() {
  const level = new BaselineLevel(BASELINE);
  let updates = 0;
  level.attached({
    chart: { panes: () => [] },
    series: {},
    requestUpdate: () => {
      updates += 1;
    },
  } as unknown as SeriesAttachedParameter<Time>);
  return { level, updates: () => updates };
}

test('a colour or width edit asks for no repaint', () => {
  const { level, updates } = attachedLevel();

  const recoloured: BaselineAppearance = { ...BASELINE, topLine: '#2962ff', bottomFill: '#2962ff47', lineWidth: 4 };
  level.setLevel(recoloured);

  expect(updates()).toBe(0);
});

test('a new base level asks for one repaint', () => {
  const { level, updates } = attachedLevel();

  level.setLevel({ ...BASELINE, baseLevel: 70 });

  expect(updates()).toBe(1);
});

test('a new fallback price source asks for one repaint', () => {
  const { level, updates } = attachedLevel();

  level.setLevel({ ...BASELINE, priceSource: 'hl2' });

  expect(updates()).toBe(1);
});
