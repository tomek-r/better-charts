import { expect, test } from '@playwright/test';
import type { SettingInputDefinition, SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import {
  OTHER_PANE_ABOVE_TRADING_OVERLAYS,
  OTHER_PANE_BELOW_TRADING_OVERLAYS,
} from '../src/features/chart/engine/surface/drawTarget';
import type {
  ChartDrawLayer,
  ChartDrawTarget,
  ChartTool,
  ChartToolHost,
} from '../src/features/chart/engine/tools/toolContract';
import { crosslinePlugin } from '../src/features/tools/lines/crosslinePlugin';
import { horizontalLinePlugin } from '../src/features/tools/lines/horizontalLinePlugin';
import { horizontalRayPlugin } from '../src/features/tools/lines/horizontalRayPlugin';
import { EXTEND_INPUT_ID, TEXT_ORIENTATION_INPUT_ID } from '../src/features/tools/lines/lineSettings';
import { trendlinePlugin } from '../src/features/tools/lines/trendlinePlugin';
import { verticalLinePlugin } from '../src/features/tools/lines/verticalLinePlugin';
import { fakePane, newPaneCalls, type PaneCalls } from './helpers/fakePane';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/**
 * The vertical line's two TradingView options: Extend, which draws the line on every pane of the chart instead of
 * the price pane alone, and Text orientation, which writes its label along the line or upright across it. Pure
 * Node, no browser: the cases place a line on a host that maps a pointer to a time, then paint the passes the
 * engine hands the tool.
 */

/** The press that places the case's one vertical line: the third bar slot of the preview host's series. */
const PRESS_X = 60;

/** A press y inside the preview host's pane, which a time-only anchor never reads. */
const PRESS_Y = 200;

/** The width every pane of a chart shares, so a line lands on the same x in all of them. */
const PANE_WIDTH = 600;

/** The price pane's height, as the preview host's viewport gives it. */
const PRICE_PANE_HEIGHT = 400;

/** The height of the pane the cases paint below the price pane: its own, never the price pane's. */
const LOWER_PANE_HEIGHT = 260;

/** The label the text-orientation cases write on their line. */
const LABEL = 'Peak';

/** The price pane's pass under the trading overlays, which is where a committed drawing's own line is stacked. */
const PRICE_PANE_LAYER: ChartDrawLayer = { surface: 'pane', depth: 'belowTradingOverlays' };

/** A vertical line as one pass painted it: the x it stands at and the span it runs between, in pane px. */
interface PaintedLine {
  readonly x: number;
  readonly top: number;
  readonly height: number;
}

/** A host that shows every drawing on every timeframe, which the preview host does not answer for. */
function verticalLineHost(): ChartToolHost {
  return { ...createPreviewToolHost(), drawingShownOnTimeframe: () => true };
}

/** One placed vertical line: the tool that holds it and the id it keeps it under. */
interface PlacedLine {
  readonly tool: ChartTool;
  readonly drawingId: string;
}

/** One committed vertical line, placed by a single press and given the case's settings over the defaults. */
function placeVerticalLine(settings: SettingValues = {}): PlacedLine {
  const tool = new verticalLinePlugin.toolClass(verticalLineHost());
  tool.pointerDown?.(PRESS_X, PRESS_Y, 'startNewDrawing');
  tool.pointerUp?.('released');
  const [drawingId] = tool.drawings?.drawingIds() ?? [];
  if (drawingId === undefined) {
    throw new Error('The press placed no vertical line.');
  }
  tool.drawings?.setSettings(drawingId, resolveSettingValues(verticalLinePlugin, settings));
  return { tool, drawingId };
}

/** A pass on one pane's canvas at a pixel ratio of 1, told that pane's own height. */
function paneTarget(calls: PaneCalls, layer: ChartDrawLayer, paneHeight: number): ChartDrawTarget {
  const context = fakePane(calls);
  const pixelScope = { horizontalPixelRatio: 1, verticalPixelRatio: 1, width: PANE_WIDTH, height: paneHeight };
  return {
    context,
    viewport: { chartRect: { x: 0, y: 0, width: PANE_WIDTH, height: paneHeight } },
    layer,
    bitmap: {
      ...pixelScope,
      withContext: (paint: (bitmapContext: CanvasRenderingContext2D) => void) => paint(context),
    },
  } as unknown as ChartDrawTarget;
}

/** The price pane's own painting of the placed line, as the chart's stacked pass does it. */
function paintOnPricePane({ tool, drawingId }: PlacedLine, calls: PaneCalls): void {
  tool.drawDrawing?.(paneTarget(calls, PRICE_PANE_LAYER, PRICE_PANE_HEIGHT), drawingId);
}

/** The tools' pass on a pane below the price pane, as the other-pane primitive hands it to every tool. */
function paintOnLowerPane(
  { tool }: PlacedLine,
  calls: PaneCalls,
  layer: ChartDrawLayer = OTHER_PANE_BELOW_TRADING_OVERLAYS,
): void {
  tool.draw?.(paneTarget(calls, layer, LOWER_PANE_HEIGHT));
}

/** The vertical lines a pass painted, read from the crisp fills a one-pixel orthogonal line is made of. */
function paintedLines(calls: PaneCalls): PaintedLine[] {
  return calls.fillRect.map(([left, top, width, height]) => ({ x: left + width / 2, top, height }));
}

/** One input the vertical line declares, by the id its value is stored under. */
function inputOf(inputId: string): SettingInputDefinition | undefined {
  return (verticalLinePlugin.inputs ?? []).find((definition) => definition.id === inputId);
}

/** The input ids a line plugin declares. */
function inputIdsOf(plugin: { readonly inputs?: readonly SettingInputDefinition[] }): string[] {
  return (plugin.inputs ?? []).map(({ id }) => id);
}

test('the vertical line starts with Extend on and its label written along the line', () => {
  const values = resolveSettingValues(verticalLinePlugin, undefined);

  expect(values.extendLine).toBe(true);
  expect(values.textOrientation).toBe('vertical');
});

test('the vertical line declares Extend and Text orientation, titled and defaulted as TradingView has them', () => {
  expect(inputOf(EXTEND_INPUT_ID)).toEqual({
    kind: 'bool',
    id: EXTEND_INPUT_ID,
    title: 'Extend',
    defaultValue: true,
  });
  const orientation = inputOf(TEXT_ORIENTATION_INPUT_ID);
  expect(orientation).toMatchObject({ kind: 'enum', title: 'Text orientation', defaultValue: 'vertical' });
  expect(orientation?.kind === 'enum' ? orientation.options.map(({ title }) => title) : []).toEqual([
    'Vertical',
    'Horizontal',
  ]);
});

test('no other line tool offers the Extend switch or the Text orientation choice', () => {
  const otherLines = [horizontalLinePlugin, horizontalRayPlugin, crosslinePlugin, trendlinePlugin];

  for (const plugin of otherLines) {
    expect(inputIdsOf(plugin)).not.toContain(EXTEND_INPUT_ID);
    expect(inputIdsOf(plugin)).not.toContain(TEXT_ORIENTATION_INPUT_ID);
  }
});

test('a vertical line saved before the two options existed resolves them to their defaults', () => {
  const values = resolveSettingValues(verticalLinePlugin, { text: 'Resistance', showTime: false });

  expect(values.extendLine).toBe(true);
  expect(values.textOrientation).toBe('vertical');
});

test('with Extend on, the line is painted on a pane below the price pane at the same x and full height', () => {
  const line = placeVerticalLine();
  const pricePane = newPaneCalls();
  const lowerPane = newPaneCalls();

  paintOnPricePane(line, pricePane);
  paintOnLowerPane(line, lowerPane);

  const [onPricePane] = paintedLines(pricePane);
  const [onLowerPane] = paintedLines(lowerPane);
  expect(onLowerPane).toEqual({ x: onPricePane.x, top: 0, height: LOWER_PANE_HEIGHT });
});

test('an extended line paints nothing above the lower pane, where the pointer overlay goes', () => {
  const lowerPane = newPaneCalls();

  paintOnLowerPane(placeVerticalLine({ text: LABEL }), lowerPane, OTHER_PANE_ABOVE_TRADING_OVERLAYS);

  expect(paintedLines(lowerPane)).toEqual([]);
});

test('the extended line carries no label and no handle on the pane below the price pane', () => {
  const lowerPane = newPaneCalls();

  paintOnLowerPane(placeVerticalLine({ text: LABEL }), lowerPane);

  expect(paintedLines(lowerPane)).toHaveLength(1);
  expect(lowerPane.fillText).toEqual([]);
  expect(lowerPane.strokes).toEqual([]);
  expect(lowerPane.roundRect).toEqual([]);
});

test('with Extend off, nothing at all is painted on the panes below the price pane', () => {
  const lowerPane = newPaneCalls();

  paintOnLowerPane(placeVerticalLine({ extendLine: false }), lowerPane);

  expect(paintedLines(lowerPane)).toEqual([]);
});

test('a drawing the chart hides reaches no pane below the price pane', () => {
  const lowerPane = newPaneCalls();
  const line = placeVerticalLine();

  line.tool.drawings?.setVisible(line.drawingId, false);
  paintOnLowerPane(line, lowerPane);

  expect(paintedLines(lowerPane)).toEqual([]);
});

test('the Extend switch leaves the price pane painting of the line exactly as it is', () => {
  const extended = newPaneCalls();
  const notExtended = newPaneCalls();

  paintOnPricePane(placeVerticalLine({ text: LABEL }), extended);
  paintOnPricePane(placeVerticalLine({ text: LABEL, extendLine: false }), notExtended);

  expect(extended).toEqual(notExtended);
});

test('Text orientation vertical turns the label a quarter turn, so it reads bottom to top', () => {
  const calls = newPaneCalls();

  paintOnPricePane(placeVerticalLine({ text: LABEL, textOrientation: 'vertical' }), calls);

  expect(calls.fillText).toContain(LABEL);
  expect(calls.rotate[0]).toBeCloseTo(-Math.PI / 2);
});

test('Text orientation horizontal writes the label across the line, unrotated', () => {
  const calls = newPaneCalls();

  paintOnPricePane(placeVerticalLine({ text: LABEL, textOrientation: 'horizontal' }), calls);

  expect(calls.fillText).toContain(LABEL);
  expect(calls.rotate).toEqual([0]);
});
