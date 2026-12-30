import { expect, test, type Page } from '@playwright/test';
import { assembleGlyphRows, priceAxisPaints, recordPriceAxisText } from './helpers/canvasText';

/**
 * A price-axis tag draws one glyph per cell, so a slow machine lets the clock tick between two glyphs of one
 * tag. `assembleGlyphRows` reads a tag back from those draws, and must still see one text per tag.
 */

/** `recordPriceAxisText` keeps the price axis: the canvas at most 100 wide and more than 100 high. */
const AXIS_WIDTH = 80;
const AXIS_HEIGHT = 200;
/** The two glyph cells of a tag, left to right, on the row the tag sits on. */
const FIRST_GLYPH_X = 10;
const SECOND_GLYPH_X = 20;
const TAG_Y = 50;
/** Long enough for the page's clock to read differently when the tag's second glyph is painted. */
const CLOCK_TICK_MS = 2;
/** Long enough for the microtask that resets the stamp before the next tag gets a callback of its own. */
const NEXT_CALLBACK_MS = 5;

/** The two glyphs of one tag. */
interface TagGlyphs {
  readonly first: string;
  readonly second: string;
}

/** One tag to paint on a canvas of the price axis' shape, with the clock ticking between its glyphs. */
interface TagDraw extends TagGlyphs {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly firstGlyphX: number;
  readonly secondGlyphX: number;
  readonly y: number;
  readonly tickMs: number;
}

/** Paints one tag glyph by glyph; self-contained because Playwright serialises it into the page. */
function drawTag(tag: TagDraw): void {
  const canvas = document.createElement('canvas');
  canvas.width = tag.canvasWidth;
  canvas.height = tag.canvasHeight;
  document.body.append(canvas);
  const context = canvas.getContext('2d')!;
  const startedAt = performance.now();
  context.fillText(tag.first, tag.firstGlyphX, tag.y);
  while (performance.now() - startedAt < tag.tickMs) {
    // Stalls the callback the way a slow machine does, so the second glyph lands on a later clock reading.
  }
  context.fillText(tag.second, tag.secondGlyphX, tag.y);
}

/** Paints one tag the way the price axis does: both glyphs inside one callback, with the clock in between. */
async function paintTag(page: Page, { first, second }: TagGlyphs): Promise<void> {
  await page.evaluate(drawTag, {
    first,
    second,
    canvasWidth: AXIS_WIDTH,
    canvasHeight: AXIS_HEIGHT,
    firstGlyphX: FIRST_GLYPH_X,
    secondGlyphX: SECOND_GLYPH_X,
    y: TAG_Y,
    tickMs: CLOCK_TICK_MS,
  });
}

/** Waits for the page to start a callback of its own, after the microtask that resets the stamp. */
async function waitForNextCallback(page: Page): Promise<void> {
  await page.evaluate((delayMs: number) => new Promise((resolve) => setTimeout(resolve, delayMs)), NEXT_CALLBACK_MS);
}

test.beforeEach(async ({ page }) => {
  await recordPriceAxisText(page);
  await page.goto('about:blank');
});

test('a tag drawn while the clock ticks is read as one text', async ({ page }) => {
  await paintTag(page, { first: '7', second: 'R' });

  const rows = assembleGlyphRows(await priceAxisPaints(page));
  expect(rows.map((row) => row.text)).toEqual(['7R']);
});

test('tags drawn in two callbacks stay two texts', async ({ page }) => {
  await paintTag(page, { first: '7', second: 'R' });
  await waitForNextCallback(page);
  await paintTag(page, { first: '6', second: 'R' });

  const rows = assembleGlyphRows(await priceAxisPaints(page));
  expect(rows.map((row) => row.text)).toEqual(['7R', '6R']);
});
