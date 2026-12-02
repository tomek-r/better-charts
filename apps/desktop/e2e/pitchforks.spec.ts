import { expect, test } from '@playwright/test';
import type { ChartDrawTarget, ChartTool, ChartToolHost } from '../src/features/chart/engine/tools/toolContract';
import { assertUniqueSettingKeys, resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import type { ChartToolPlugin } from '../src/features/tools/chartToolPlugin';
import { insidePitchforkPlugin } from '../src/features/tools/pitchforks/insidePitchforkPlugin';
import { modifiedSchiffPitchforkPlugin } from '../src/features/tools/pitchforks/modifiedSchiffPitchforkPlugin';
import type { PitchforkVariant } from '../src/features/tools/pitchforks/pitchforkGeometry';
import { pitchforkPlugin } from '../src/features/tools/pitchforks/pitchforkPlugin';
import { schiffPitchforkPlugin } from '../src/features/tools/pitchforks/schiffPitchforkPlugin';
import { expectEachPluginBuildsItsTool, createPreviewToolHost } from './helpers/fakeToolHost';

/**
 * The pitchfork tools' shared factory: the rail, cursor, toolbar and anchor rule every one of the four
 * variants declares the same way, the style rows their painters draw with, the median they always draw and
 * the first segment a half-placed fork previews. Pure Node, no browser.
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

/** What one paint on the pane recorded: the path it built and the strokes it ran. */
type PanePainting = ReturnType<typeof spyContext>;

/** The recorded painting of one draw pass on the pane, under the trading overlays. */
function paintOnPane(paint: (target: ChartDrawTarget) => void): PanePainting {
  const painting = spyContext();
  paint({
    context: painting.context,
    layer: { surface: 'pane', depth: 'belowTradingOverlays' },
    isDark: false,
    pixelRatio: 1,
  } as unknown as ChartDrawTarget);
  return painting;
}

/** The three presses that place one fork, one per anchor: A, B and C, in pane CSS px. */
const FORK_PRESSES: ReadonlyArray<readonly [number, number]> = [
  [20, 100],
  [60, 200],
  [160, 300],
];

/** The median's stroke as a fork starts: the red two-pixel line the Style tab's median row edits. */
const MEDIAN_STROKE = { strokeStyle: '#f23645', lineWidth: 2 };

/** One fork placed by its three presses on the host that maps a pointer to a time and a price. */
function placeFork(plugin: ChartToolPlugin): ChartTool {
  const tool = new plugin.toolClass(createPreviewToolHost());
  for (const [x, y] of FORK_PRESSES) {
    tool.pointerDown?.(x, y, 'startNewDrawing');
    tool.pointerUp?.('released');
  }
  return tool;
}

/** The one fork the three presses placed, as the id the tool holds it under. */
function soleDrawingId(tool: ChartTool): string {
  const drawingIds = tool.drawings?.drawingIds() ?? [];
  if (drawingIds.length !== 1) {
    throw new Error(`The three presses placed ${drawingIds.length} forks instead of one.`);
  }
  return drawingIds[0];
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
  expectEachPluginBuildsItsTool(PITCHFORKS, stubHost);
});

test('after the first click on any pitchfork variant, moving the pointer previews the A–B segment', () => {
  for (const plugin of PITCHFORKS) {
    const tool = new plugin.toolClass(createPreviewToolHost());

    tool.pointerDown?.(20, 100, 'startNewDrawing');
    tool.pointerUp?.('released');
    tool.pointerHover?.(60, 200);

    const spy = paintOnPane((target) => tool.draw?.(target));

    expect(spy.moveTo).toContainEqual([20, 100]);
    expect(spy.lineTo).toContainEqual([60, 200]);
    expect(
      spy.strokes.filter(({ strokeStyle, lineWidth }) => strokeStyle === '#f23645' && lineWidth === 2),
    ).toHaveLength(1);
  }
});

test('every pitchfork always draws its median, so its row carries no visibility checkbox', () => {
  for (const plugin of PITCHFORKS) {
    const median = plugin.styles?.find(({ id }) => id === 'median');
    expect(median).toMatchObject({ kind: 'line', alwaysVisible: true });
  }
});

test('a fork whose stored median visibility is false still strokes its median in the median colour', () => {
  for (const plugin of PITCHFORKS) {
    const tool = placeFork(plugin);
    const drawingId = soleDrawingId(tool);
    const hiddenMedian = resolveSettingValues(plugin, { 'median.visible': false });
    expect(hiddenMedian['median.visible']).toBe(false);

    tool.drawings?.setSettings(drawingId, hiddenMedian);
    const painting = paintOnPane((target) => tool.drawDrawing?.(target, drawingId));

    expect(painting.strokes).toContainEqual(MEDIAN_STROKE);
  }
});
