import { expect, test } from '@playwright/test';
import type { SettingInputDefinition, SettingValues } from '../src/features/chart/engine/settings/settingInputs';
import { assertUniqueSettingKeys, resolveSettingValues } from '../src/features/chart/engine/settings/settingsSchema';
import { disjointChannelPlugin } from '../src/features/tools/channels/disjointChannelPlugin';
import { flatTopBottomPlugin } from '../src/features/tools/channels/flatTopBottomPlugin';
import { parallelChannelPlugin } from '../src/features/tools/channels/parallelChannelPlugin';
import type { PaneCalls } from './helpers/fakePane';
import { paintedDrawing, placeChannelWith, soleDrawingId } from './helpers/placedChannel';
import { createPreviewToolHost } from './helpers/fakeToolHost';

/**
 * The Prices switch of the flat top/bottom and the disjoint channel, as TradingView offers it: off until the
 * drawing asks for it, each anchor's price written beside that anchor at the drawing's own font size. The
 * parallel channel does not offer it, and a channel saved before the switch existed writes no price. Pure
 * Node, no browser.
 */

/** The channels TradingView gives the Style tab's Prices switch; the parallel channel is not one of them. */
const PRICE_LABEL_CHANNELS = [flatTopBottomPlugin, disjointChannelPlugin] as const;

/** The three presses that place a channel: (1080 s, 300), (1200 s, 300) and (1080 s, 250), in pane CSS px. */
const CHANNEL_PRESSES: ReadonlyArray<readonly [number, number]> = [
  [20, 100],
  [60, 100],
  [20, 150],
];

/** How many anchors a channel's gesture places, and so how many prices its Prices switch writes. */
const CHANNEL_ANCHOR_COUNT = 3;

/** The size TradingView writes each anchor's price at until the drawing's own size is set, in pane CSS px. */
const DEFAULT_PRICES_FONT_SIZE = 12;

/** The size a case stores to tell the drawing's own prices from the default ones. */
const CHOSEN_PRICES_FONT_SIZE = 16;

/** The settings a drawing saved before the Prices switch existed holds, which are none. */
const NOTHING_STORED: SettingValues = {};

test('both channels declare Prices, off and at 12 px, and the parallel channel declares neither', () => {
  for (const plugin of PRICE_LABEL_CHANNELS) {
    const values = resolveSettingValues(plugin, NOTHING_STORED);
    const prices = channelInputOf(plugin, 'showPrices');
    const fontSizes = channelInputOf(plugin, 'pricesFontSize');

    expect(prices).toMatchObject({ kind: 'bool', title: 'Prices' });
    expect(fontSizes).toMatchObject({ kind: 'int', title: 'Prices font size' });
    expect(values.showPrices).toBe(false);
    expect(values.pricesFontSize).toBe(DEFAULT_PRICES_FONT_SIZE);
    expect(() => assertUniqueSettingKeys(plugin)).not.toThrow();
  }
  const parallelInputIds = parallelChannelPlugin.inputs?.map(({ id }) => id) ?? [];

  expect(parallelInputIds).not.toContain('showPrices');
  expect(parallelInputIds).not.toContain('pricesFontSize');
});

test('with Prices on each anchor carries its price, written in the default 12 px font', () => {
  for (const plugin of PRICE_LABEL_CHANNELS) {
    const calls = paintChannelPrices(plugin, { showPrices: true });

    expect(calls.fillText).toHaveLength(CHANNEL_ANCHOR_COUNT);
    expect(calls.fontAtFillText).toEqual(anchorFontsOf(DEFAULT_PRICES_FONT_SIZE));
  }
});

test('with Prices off, or never stored, the channel writes no price beside its anchors', () => {
  for (const plugin of PRICE_LABEL_CHANNELS) {
    expect(paintChannelPrices(plugin, { showPrices: false }).fillText).toEqual([]);
    expect(paintChannelPrices(plugin, NOTHING_STORED).fillText).toEqual([]);
  }
});

test('the Prices font size a drawing stores writes every price in that font', () => {
  for (const plugin of PRICE_LABEL_CHANNELS) {
    const calls = paintChannelPrices(plugin, { showPrices: true, pricesFontSize: CHOSEN_PRICES_FONT_SIZE });

    expect(calls.fontAtFillText).toEqual(anchorFontsOf(CHOSEN_PRICES_FONT_SIZE));
  }
});

/** One Style row of a channel, by the id it is stored under, so a case can read the row the dialog shows. */
function channelInputOf(
  plugin: (typeof PRICE_LABEL_CHANNELS)[number],
  inputId: string,
): SettingInputDefinition | undefined {
  return plugin.inputs?.find(({ id }) => id === inputId);
}

/** The pane calls of one channel, placed by its three presses with the settings the case stores on it. */
function paintChannelPrices(plugin: (typeof PRICE_LABEL_CHANNELS)[number], stored: SettingValues): PaneCalls {
  const tool = new plugin.toolClass(createPreviewToolHost());
  placeChannelWith(tool, CHANNEL_PRESSES);
  const drawingId = soleDrawingId(tool);
  tool.drawings?.setSettings(drawingId, resolveSettingValues(plugin, stored));
  return paintedDrawing(tool, drawingId);
}

/** The font each of a channel's prices is written in at one size: the tag style's own weight and family. */
function anchorFontsOf(fontSize: number): string[] {
  const font = `400 ${fontSize}px system-ui, sans-serif`;
  return Array.from({ length: CHANNEL_ANCHOR_COUNT }, () => font);
}
