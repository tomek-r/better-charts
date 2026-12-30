import { expect, test } from '@playwright/test';
import { barStyleAppearanceOf } from '../src/features/chart/chartSettings/barStyleAppearanceSetting';
import { BAR_STYLE_SETTINGS } from '../src/features/chart/chartSettings/barStyleSettings';
import type { BarStyleSettingValues } from '../src/features/chart/chartSettings/chartSettings';
import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import {
  sameBarStyleAppearance,
  type HeikinAshiAppearance,
} from '../src/features/chart/engine/barStyle/barStyleAppearance';
import { HeikinAshiChain, heikinAshiBars, nextHeikinAshiBar } from '../src/features/chart/engine/barStyle/heikinAshi';
import { quoteMovedOntoClose } from '../src/features/chart/engine/quotes/drawnQuote';

/**
 * The Heikin Ashi formula: the close averages the four prices, the open is the middle of the closes before
 * it, and the range spans them. The numbers below are worked out by hand from the raw bars they chain.
 *
 * The style's own setting says whether the price scale keeps the real prices, which is off by default: the
 * drawn series then labels its Heikin Ashi close and the legend prints the Heikin Ashi bars.
 */

/** Raw bars whose prices are all halves and quarters, so every Heikin Ashi price is exact in binary. */
const FIRST_BAR: RenderBar = { time: 1_700_000_000, open: 10, high: 11, low: 9, close: 10.5, volume: 100 };
const SECOND_BAR: RenderBar = { time: 1_700_000_060, open: 10.5, high: 12, low: 10, close: 11.5, volume: 110 };
const THIRD_BAR: RenderBar = { time: 1_700_000_120, open: 11, high: 11.5, low: 10.5, close: 11, volume: 120 };

test('three bars chain into the Heikin Ashi bars worked out by hand', () => {
  expect(heikinAshiBars([FIRST_BAR, SECOND_BAR, THIRD_BAR])).toEqual([
    // close (10 + 11 + 9 + 10.5)/4, open (10 + 10.5)/2, the range spanning both.
    { time: 1_700_000_000, open: 10.25, high: 11, low: 9, close: 10.125, volume: 100 },
    // close (10.5 + 12 + 10 + 11.5)/4, open (10.25 + 10.125)/2.
    { time: 1_700_000_060, open: 10.1875, high: 12, low: 10, close: 11, volume: 110 },
    // close (11 + 11.5 + 10.5 + 11)/4, open (10.1875 + 11)/2.
    { time: 1_700_000_120, open: 10.59375, high: 11.5, low: 10.5, close: 11, volume: 120 },
  ]);
});

test('a replaced last bar chains on the Heikin Ashi bar before it, not on the raw bar', () => {
  const heikinAshi = heikinAshiBars([FIRST_BAR, SECOND_BAR]);
  const replaced = { ...THIRD_BAR, open: 11.75, high: 12.25, low: 10.75, close: 11.25 };

  const chained = nextHeikinAshiBar(replaced, heikinAshi[1]);

  expect(chained).toEqual({
    time: 1_700_000_120,
    // The middle of the Heikin Ashi closes before it: (10.1875 + 11)/2, not (10.5 + 11.5)/2.
    open: 10.59375,
    high: 12.25,
    low: 10.59375,
    close: 11.5,
    volume: 120,
  });
  expect(chained.open).not.toBe((SECOND_BAR.open + SECOND_BAR.close) / 2);
  expect(chained).toEqual(heikinAshiBars([FIRST_BAR, SECOND_BAR, replaced])[2]);
});

test('the first Heikin Ashi bar opens in the middle of its own open and close', () => {
  expect(nextHeikinAshiBar(FIRST_BAR, undefined).open).toBe((FIRST_BAR.open + FIRST_BAR.close) / 2);
  expect(nextHeikinAshiBar(FIRST_BAR, undefined).open).toBe(10.25);
});

/** The Heikin Ashi appearance the chart reads off a saved settings document, narrowed to its own style. */
function heikinAshiAppearance(values: BarStyleSettingValues): HeikinAshiAppearance {
  const appearance = barStyleAppearanceOf('heikinAshi', values);
  if (appearance.style !== 'heikinAshi') {
    throw new Error('The Heikin Ashi settings read as another bar style.');
  }
  return appearance;
}

test('the Heikin Ashi chart keeps the real prices off its price scale until its own setting asks for them', () => {
  expect(heikinAshiAppearance({}).realPrices).toBe(false);
  expect(heikinAshiAppearance({ realPricesOnPriceScale: true }).realPrices).toBe(true);
});

test('the real prices checkbox opens the Heikin Ashi section, before the candle colours', () => {
  expect(BAR_STYLE_SETTINGS.heikinAshi.fields[0]?.key).toBe('realPricesOnPriceScale');
});

test('a real prices value that is no boolean leaves the Heikin Ashi price scale alone', () => {
  expect(heikinAshiAppearance({ realPricesOnPriceScale: 'true' }).realPrices).toBe(false);
});

test('ticking the real prices setting repaints the Heikin Ashi chart', () => {
  const unticked = heikinAshiAppearance({});
  const ticked = heikinAshiAppearance({ realPricesOnPriceScale: true });

  expect(sameBarStyleAppearance(unticked, ticked)).toBe(false);
  expect(sameBarStyleAppearance(unticked, heikinAshiAppearance({}))).toBe(true);
});

/**
 * The quote the price axis draws: the Bid tag and line mark the Heikin Ashi close while that close is what the
 * scale shows, so the Ask keeps the real spread above it and the countdown tag sits under the same drawn Bid.
 */

test('a quote with no drawn close stays at the real bid and ask', () => {
  expect(quoteMovedOntoClose({ bid: 11, ask: 11.25 }, undefined, 'bid')).toEqual({ ask: 11.25, bid: 11 });
});

test('a drawn close puts the bid on it and keeps the real spread above it', () => {
  expect(quoteMovedOntoClose({ bid: 11, ask: 11.25 }, 10.5, 'bid')).toEqual({ bid: 10.5, ask: 10.75 });
});

test('a real bid alone is drawn on the close, with no ask to space above it', () => {
  expect(quoteMovedOntoClose({ bid: 11 }, 10.5, 'bid')).toEqual({ bid: 10.5, ask: undefined });
});

test('a real ask alone leaves the drawn quote without a bid', () => {
  expect(quoteMovedOntoClose({ ask: 11.25 }, 10.5, 'bid')).toEqual({ ask: 11.25, bid: undefined });
});

test('a Heikin Ashi chain holding no bar has no newest one', () => {
  expect(new HeikinAshiChain().newest()).toBeUndefined();
});

test('the newest bar of a rebuilt Heikin Ashi chain is the last one it wrote', () => {
  const chain = new HeikinAshiChain();
  chain.rebuild([FIRST_BAR, SECOND_BAR, THIRD_BAR]);

  expect(chain.newest()).toEqual(heikinAshiBars([FIRST_BAR, SECOND_BAR, THIRD_BAR])[2]);
});

test('an advanced bar becomes the newest bar of the Heikin Ashi chain', () => {
  const chain = new HeikinAshiChain();
  chain.rebuild([FIRST_BAR, SECOND_BAR]);

  const advanced = chain.advance(THIRD_BAR).bar;

  expect(advanced).toEqual(heikinAshiBars([FIRST_BAR, SECOND_BAR, THIRD_BAR])[2]);
  expect(chain.newest()).toEqual(advanced);
});
