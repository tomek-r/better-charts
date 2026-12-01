import { expect, test } from '@playwright/test';
import type { ChartToolHost } from '../src/features/chart/engine/tools/toolContract';
import { assertUniqueSettingKeys, resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import { insidePitchforkPlugin } from '../src/features/tools/pitchforks/insidePitchforkPlugin';
import { modifiedSchiffPitchforkPlugin } from '../src/features/tools/pitchforks/modifiedSchiffPitchforkPlugin';
import { pitchforkPlugin } from '../src/features/tools/pitchforks/pitchforkPlugin';
import { schiffPitchforkPlugin } from '../src/features/tools/pitchforks/schiffPitchforkPlugin';

/**
 * The pitchfork tools' shared factory: the rail, cursor, toolbar and anchor rule every one of the four
 * variants declares the same way, and the style rows their painters draw with. Pure Node, no browser.
 */

/** The four registered variants, in registry order. */
const PITCHFORKS: readonly ChartToolPlugin[] = [
  pitchforkPlugin,
  schiffPitchforkPlugin,
  modifiedSchiffPitchforkPlugin,
  insidePitchforkPlugin,
];

/** A host with only what building a tool touches: the repaint its drawings ask for. */
function stubHost(): ChartToolHost {
  return { requestRepaint: () => undefined } as unknown as ChartToolHost;
}

test('the four variants are four tools with their own ids and rail labels', () => {
  expect(PITCHFORKS.map(({ id }) => id)).toEqual([
    'pitchfork',
    'schiffPitchfork',
    'modifiedSchiffPitchfork',
    'insidePitchfork',
  ]);
  expect(PITCHFORKS.map(({ label }) => label)).toEqual([
    'Pitchfork',
    'Schiff pitchfork',
    'Modified Schiff pitchfork',
    'Inside pitchfork',
  ]);
});

test('a pitchfork sits in the trend-lines rail under its own section and places drawings with a crosshair', () => {
  for (const plugin of PITCHFORKS) {
    expect(plugin.railGroup).toEqual({ id: 'trendLines', label: 'Trend line tools', section: 'Pitchforks' });
    expect(plugin.cursor).toBe('crosshair');
    expect(plugin.placesDrawings).toBe(true);
    expect(plugin.toolbarStyle).toEqual({ lineStyleId: 'median' });
  }
});

test('a pitchfork holds the three time-and-price anchors A, B and C', () => {
  for (const plugin of PITCHFORKS) {
    expect(plugin.points).toEqual({ min: 3, max: 3, anchor: 'timePrice' });
  }
});

test('a pitchfork declares no setting key twice', () => {
  for (const plugin of PITCHFORKS) {
    expect(() => assertUniqueSettingKeys(plugin)).not.toThrow();
  }
});

test('the fork starts red and solid at two pixels, shades the two inner levels and hides the outer ones', () => {
  for (const plugin of PITCHFORKS) {
    const values = resolveSettingValues(plugin, undefined);
    expect(values['median.visible']).toBe(true);
    expect(values['median.color']).toBe('#f23645');
    expect(values['median.width']).toBe(2);
    expect(values['median.style']).toBe('solid');
    expect(values['level05.visible']).toBe(true);
    expect(values['level05.color']).toBe('#089981');
    expect(values['level05.width']).toBe(1);
    expect(values['level10.visible']).toBe(true);
    expect(values['level10.color']).toBe('#2962ff');
    expect(values['level10.width']).toBe(2);
    expect(values['level15.visible']).toBe(false);
    expect(values['level20.visible']).toBe(false);
    expect(values['background.visible']).toBe(true);
    expect(values['background.color']).toBe('#08998126');
    expect(values.extendLines).toBe(false);
  }
});

test('every pitchfork builds its tool from the chart host', () => {
  for (const plugin of PITCHFORKS) {
    const tool = new plugin.toolClass(stubHost());
    expect(typeof tool.pointerDown).toBe('function');
    expect(tool.drawings).toBeDefined();
  }
});
