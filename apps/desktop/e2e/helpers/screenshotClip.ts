import type { Page } from '@playwright/test';
import { waitTwoAnimationFrames } from './animationFrames';
import { decodePng, type DecodedPng } from './pngPixels';

/** The part of a page a screenshot reads, in CSS px from the page's top-left corner. */
export interface Clip {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A screenshot of `clip` taken after the page paints two frames, with animations disabled and no caret. */
export async function screenshotClip(page: Page, clip: Clip): Promise<DecodedPng> {
  await waitTwoAnimationFrames(page);
  return decodePng(await page.screenshot({ clip, animations: 'disabled', caret: 'hide' }));
}
