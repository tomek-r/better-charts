import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { detachedElementCount, openDomProbe, windowListenerCount } from './helpers/detachedElements';
import {
  OUTDATED_HISTORY_READER_MESSAGE,
  OUTDATED_HISTORY_READER_STATUS,
  expectGuideLocked,
} from './helpers/outdatedComponent';
import { waitForLiveChart } from './helpers/savedBarsPage';
import { markSetupCompleted, setupCompleteDialog, setupGuideDialog } from './helpers/setupGuide';
import { expectNoErrors, gotoWithStub, pushBridgeStatus } from './helpers/tauriStub';

/** The reader status that lets the window return to its chart and finish the setup. */
const CONNECTED_READER_STATUS = { state: 'connected', historyReaderConnected: true } as const;

/** The window events the lock listens to, whose counts a cycle must leave as it found them. */
const WINDOW_EVENTS = ['keydown', 'resize', 'pointermove'] as const;

/** The prototype whose instances the detached-backdrop count gathers. */
const BACKDROP_PROTOTYPE = 'HTMLDivElement.prototype';

/** The backdrop layer the guide draws behind it, which a leaked exit would keep off the page. */
const GUIDE_BACKDROP_SELECTOR = '.setup-guide-backdrop';

/** The class the guide backdrop wears while its exit animation plays. */
const FINISHING_BACKDROP_CLASS = /\bis-finishing\b/;

/** The attribute a surface carries while it is kept aside instead of removed. */
const SET_ASIDE_SELECTOR = '[data-set-aside]';

/** The cycles run before the detached-backdrop count that the later cycles may not pass. */
const CYCLES_BEFORE_BASELINE = 2;

/** The further cycles run before asserting that the lock and unlock leaked nothing. */
const CYCLES_AFTER_BASELINE = 6;

/** The time the final probe may take to see the detached backdrops garbage collected. */
const POLL_TIMEOUT_MS = 20_000;

/** One lock and unlock of the window, with the refusal returning while the leaving guide fades. */
async function runCycle(page: Page): Promise<void> {
  await pushBridgeStatus(page, OUTDATED_HISTORY_READER_STATUS);
  await expectGuideLocked(setupGuideDialog(page), OUTDATED_HISTORY_READER_MESSAGE);

  await pushBridgeStatus(page, CONNECTED_READER_STATUS);
  await expect(page.locator(GUIDE_BACKDROP_SELECTOR)).toHaveClass(FINISHING_BACKDROP_CLASS);
  await pushBridgeStatus(page, OUTDATED_HISTORY_READER_STATUS);
  await expectGuideLocked(setupGuideDialog(page), OUTDATED_HISTORY_READER_MESSAGE);

  await pushBridgeStatus(page, CONNECTED_READER_STATUS);
  const finished = setupCompleteDialog(page);
  await expect(finished).toBeVisible();
  await finished.getByRole('button', { name: 'Happy trading' }).click();
  await expect(finished).toBeHidden();
}

/** Runs `cycles` lock-and-unlock cycles in a row. */
async function runCycles(page: Page, cycles: number): Promise<void> {
  for (let cycle = 0; cycle < cycles; cycle += 1) {
    await runCycle(page);
  }
}

/** The live listener count of every window event the lock listens to. */
async function windowListenerCounts(cdp: CDPSession): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const eventType of WINDOW_EVENTS) {
    counts[eventType] = await windowListenerCount(cdp, eventType);
  }
  return counts;
}

/** What the cycles may leak, so a failing poll names the leak that stayed behind. */
interface LeakSnapshot {
  readonly listeners: Record<string, number>;
  readonly leakedBackdrops: number;
  readonly setAside: number;
}

/** The leaks the page carries now, the detached backdrops measured past their baseline. */
async function leakSnapshot(cdp: CDPSession, page: Page, detachedBackdropsAtBaseline: number): Promise<LeakSnapshot> {
  const detachedBackdrops = await detachedElementCount(cdp, BACKDROP_PROTOTYPE, GUIDE_BACKDROP_SELECTOR);
  return {
    listeners: await windowListenerCounts(cdp),
    leakedBackdrops: Math.max(0, detachedBackdrops - detachedBackdropsAtBaseline),
    setAside: await page.locator(SET_ASIDE_SELECTOR).count(),
  };
}

test('locking and unlocking the window for an outdated MT5 component leaks nothing', async ({ page }) => {
  test.slow();
  await markSetupCompleted(page);
  const errors = await gotoWithStub(page);
  await waitForLiveChart(page);
  const cdp = await openDomProbe(page);
  const listenersBefore = await windowListenerCounts(cdp);

  await runCycles(page, CYCLES_BEFORE_BASELINE);
  const detachedBackdropsAtBaseline = await detachedElementCount(cdp, BACKDROP_PROTOTYPE, GUIDE_BACKDROP_SELECTOR);
  await runCycles(page, CYCLES_AFTER_BASELINE);

  await expect
    .poll(() => leakSnapshot(cdp, page, detachedBackdropsAtBaseline), { timeout: POLL_TIMEOUT_MS })
    .toEqual({ listeners: listenersBefore, leakedBackdrops: 0, setAside: 0 });

  expectNoErrors(errors);
});
