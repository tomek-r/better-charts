import { expect, test } from '@playwright/test';
import type { ChartDrawTarget, ChartToolHost } from '../src/features/chart/engine/tools/toolContract';
import { assertUniqueSettingKeys, resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import { insidePitchforkPlugin } from '../src/features/tools/pitchforks/insidePitchforkPlugin';
import { modifiedSchiffPitchforkPlugin } from '../src/features/tools/pitchforks/modifiedSchiffPitchforkPlugin';
import type { PitchforkVariant } from '../src/features/tools/pitchforks/pitchforkGeometry';
import { pitchforkPlugin } from '../src/features/tools/pitchforks/pitchforkPlugin';
import { schiffPitchforkPlugin } from '../src/features/tools/pitchforks/schiffPitchforkPlugin';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/**
 * The pitchfork tools' shared factory: the rail, cursor, toolbar and anchor rule every one of the four
 * variants declares the same way, and the style rows their painters draw with, plus the first segment a
 * half-placed fork previews. Pure Node, no browser.
 */

/** The four registered variants, in registry order. */
const PITCHFORKS: readonly ChartToolPlugin[] = [
  pitchforkPlugin,
  schiffPitchforkPlugin,
  modifiedSchiffPitchforkPlugin,
  insidePitchforkPlugin,
];

/** The layout each variant starts on, in the same order: a fork's own, until the Style tab chooses another. */
const PITCHFORK_STYLES: readonly PitchforkVariant[] = ['original', 'schiff', 'modifiedSchiff', 'inside'];

/** A host with only what building a tool touches: the repaint its drawings ask for. */
function stubHost(): ChartToolHost {
  return { requestRepaint: () => undefined } as unknown as ChartToolHost;
}

/**
 * A canvas context that records the path a painter builds and the stroke style and width each stroke
 * runs with. Anything else a painter reaches for (fills, gradients, dashes) is an inert no-op.
 */
function spyContext() {
  const moveTo: Array<[number, number]> = [];
  const lineTo: Array<[number, number]> = [];
  const strokes: Array<{ strokeStyle: string; lineWidth: number }> = [];
  const dashSets: number[][] = [];

  const noop: unknown = new Proxy(() => undefined, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : noop),
    apply: () => noop,
  });

  const state: Record<string | symbol, unknown> = {
    strokeStyle: '#000000',
    fillStyle: '#000000',
    lineWidth: 1,
    beginPath: () => undefined,
    save: () => undefined,
    restore: () => undefined,
    moveTo: (x: number, y: number) => moveTo.push([x, y]),
    lineTo: (x: number, y: number) => lineTo.push([x, y]),
    setLineDash: (segments: number[] = []) => dashSets.push([...segments]),
    stroke: () => strokes.push({ strokeStyle: state.strokeStyle as string, lineWidth: state.lineWidth as number }),
  };

  const context = new Proxy(state, {
    get: (target, key) => (key in target ? target[key] : noop),
  }) as unknown as CanvasRenderingContext2D;

  return { context, moveTo, lineTo, strokes, dashSets };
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
    expect(plugin.toolbarStyle).toEqual({ lineStyleId: 'median', oneColorStyleId: 'useOneColor' });
  }
});

test('a pitchfork holds the three time-and-price anchors A, B and C', () => {
  for (const plugin of PITCHFORKS) {
    expect(plugin.points).toEqual({ min: 3, max: 3, anchor: 'timePrice', timeCoordinate: 'bar' });
  }
});

test('a pitchfork declares no setting key twice', () => {
  for (const plugin of PITCHFORKS) {
    expect(() => assertUniqueSettingKeys(plugin)).not.toThrow();
  }
});

test('the fork starts red and solid at two pixels, shades the two inner levels and hides the outer ones', () => {
  PITCHFORKS.forEach((plugin, index) => {
    const values = resolveSettingValues(plugin, undefined);
    expect(values['extendLines.visible']).toBe(false);
    expect(values['median.visible']).toBe(true);
    expect(values['median.color']).toBe('#f23645');
    expect(values['median.width']).toBe(2);
    expect(values['median.style']).toBe('solid');
    expect(values['level025.visible']).toBe(false);
    expect(values['level025.value']).toBe(0.25);
    expect(values['level0382.visible']).toBe(false);
    expect(values['level0382.value']).toBe(0.382);
    expect(values['level05.visible']).toBe(true);
    expect(values['level05.value']).toBe(0.5);
    expect(values['level05.color']).toBe('#089981');
    expect(values['level05.width']).toBe(2);
    expect(values['level0618.visible']).toBe(false);
    expect(values['level0618.value']).toBe(0.618);
    expect(values['level075.visible']).toBe(false);
    expect(values['level075.value']).toBe(0.75);
    expect(values['level075.color']).toBe('#00bcd4');
    expect(values['level10.visible']).toBe(true);
    expect(values['level10.value']).toBe(1);
    expect(values['level10.color']).toBe('#2962ff');
    expect(values['level10.width']).toBe(2);
    expect(values['level15.visible']).toBe(false);
    expect(values['level15.value']).toBe(1.5);
    expect(values['level15.color']).toBe('#9c27b0');
    expect(values['level175.visible']).toBe(false);
    expect(values['level175.value']).toBe(1.75);
    expect(values['level175.color']).toBe('#e91e63');
    expect(values['level20.visible']).toBe(false);
    expect(values['level20.value']).toBe(2);
    expect(values['level20.color']).toBe('#f77c80');
    expect(values['useOneColor.visible']).toBe(false);
    expect(values['background.visible']).toBe(true);
    expect(values['background.opacity']).toBe(20);
    expect(values.pitchforkStyle).toBe(PITCHFORK_STYLES[index]);
  });
});

test('every pitchfork builds its tool from the chart host', () => {
  for (const plugin of PITCHFORKS) {
    const tool = new plugin.toolClass(stubHost());
    expect(typeof tool.pointerDown).toBe('function');
    expect(tool.drawings).toBeDefined();
  }
});

test('after the first click on any pitchfork variant, moving the pointer previews the A–B segment', () => {
  for (const plugin of PITCHFORKS) {
    const tool = new plugin.toolClass(createPreviewToolHost());

    tool.pointerDown?.(20, 100, 'startNewDrawing');
    tool.pointerUp?.('released');
    tool.pointerHover?.(60, 200);

    const spy = spyContext();
    tool.draw?.({
      context: spy.context,
      layer: { surface: 'pane', depth: 'belowTradingOverlays' },
      isDark: false,
      pixelRatio: 1,
    } as unknown as ChartDrawTarget);

    expect(spy.moveTo).toContainEqual([20, 100]);
    expect(spy.lineTo).toContainEqual([60, 200]);
    expect(
      spy.strokes.filter(({ strokeStyle, lineWidth }) => strokeStyle === '#f23645' && lineWidth === 2),
    ).toHaveLength(1);
  }
});
