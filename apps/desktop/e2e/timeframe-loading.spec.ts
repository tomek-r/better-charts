import { expect, test, type Locator, type Page } from '@playwright/test';
import { SLOW_INTERVAL_MS } from '../src/features/chart/timeframes/useSlowIntervalRequest';
import type { BrokerSymbol, Candle, IndicatorTick } from '../src/shared/bridge/types';
import { STUB_ACCOUNT_KEY, seedSavedSelection } from './helpers/savedSelection';
import {
  STUB_NOW,
  brokerSymbolFixture,
  eurusdQuote,
  expectNoErrors,
  gotoWithStub,
  pausePageClockAhead,
  pushEvent,
  pushNewSessionBridgeStatus,
  stubInvocations,
  windowCandles,
  type RecordedTicks,
} from './helpers/tauriStub';

/** How long the stub takes to answer every history and tick bars request in these cases. */
const ANSWER_DELAY_MS = SLOW_INTERVAL_MS + 2000;

/** How long a click that must send nothing is left to prove it sent nothing. */
const NO_REQUEST_WAIT_MS = 100;

/** How long a repeated pick is left while the read its first pick started is still in flight. */
const LOADING_PICK_WAIT_MS = 500;

/** How long the search dialog's debounce needs before it sends its query, which a paused clock would hold. */
const SEARCH_DEBOUNCE_WAIT_MS = 400;

/** How far before STUB_NOW the first recorded tick sits, so the chart's newest instant still covers all of them. */
const FIRST_TICK_OFFSET_MS = 60_000;

/** Gap between the recorded ticks, which the stub groups into the bars of the 1-tick interval. */
const TICK_SPACING_MS = 1_000;

/** The price of the first recorded tick, from which every later tick rises by one point. */
const FIRST_TICK_PRICE = 1.085;

/** How much each recorded tick's price rises above the price of the tick before it. */
const TICK_PRICE_STEP = 0.0001;

/**
 * Ticks the stub serves for the chart symbol, so a tick interval draws bars instead of staying empty: twenty
 * give the 10 tick interval two whole bars and still leave the 100 tick interval none.
 */
const RECORDED_TICK_COUNT = 20;

/** The ticks the stub serves for `symbol`: twenty, rising a point each from `firstPrice`, all before STUB_NOW. */
function recordedTicksOf(symbol: string, firstPrice: number): RecordedTicks {
  return {
    symbol,
    ticks: Array.from({ length: RECORDED_TICK_COUNT }, (_, index): IndicatorTick => {
      const price = (firstPrice + index * TICK_PRICE_STEP).toFixed(4);
      return {
        timeMs: STUB_NOW - FIRST_TICK_OFFSET_MS + index * TICK_SPACING_MS,
        bid: price,
        ask: price,
        last: price,
        volume: 1,
      };
    }),
  };
}

/** The close of the newest bar those ticks build: the price of the last tick. */
function lastTickPriceOf(firstPrice: number): number {
  return Number((firstPrice + (RECORDED_TICK_COUNT - 1) * TICK_PRICE_STEP).toFixed(4));
}

/** The symbol the app opens on, whose ticks every tick interval case below draws. */
const CHART_SYMBOL = 'EURUSD';

/** The chart symbol's recorded ticks, which every case below opens with. */
const CHART_TICKS = recordedTicksOf(CHART_SYMBOL, FIRST_TICK_PRICE);

const RECORDED_TICKS: RecordedTicks[] = [CHART_TICKS];

/** The symbol the switch case below picks through the search dialog, which the stub's broker offers. */
const SWITCHED_SYMBOL = 'GBPUSD';

/** The price of its first recorded tick, far from the chart symbol's, so a stale bar cannot pass for its own. */
const SWITCHED_SYMBOL_FIRST_TICK_PRICE = 1.2;

const intervalButton = (page: Page, label: string) =>
  page.getByRole('group', { name: 'Chart timeframe' }).getByRole('button', { name: label, exact: true });

/** Every button of the header, in order, so a case can prove which intervals the header shows. */
const headerButtons = (page: Page) => page.getByRole('group', { name: 'Chart timeframe' }).getByRole('button');

/** The chart's heading, which names the symbol on screen. */
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

/** The centered live region that tells the user what the empty chart waits on. */
const waitNotice = (page: Page) => page.locator('.chart-wait-notice');

/** The chart's section, which waits — its chart, overlay box and controls hidden — while it draws no bars. */
const chartSection = (page: Page) => page.locator('.chart-section');

/** The one loading message the page shows, which belongs to the screen below rather than to the chart frame. */
const loadingMessage = (page: Page) => page.locator('.loading-message');

/** The full-window screen that stands in for the window, blurred and without its top bar, while the chart loads. */
const loadingScreen = (page: Page) => page.getByRole('region', { name: 'Loading market data' });

/** How many bars the chart draws, which a case polls until the chart's first read has landed. */
async function barCount(page: Page): Promise<number> {
  return page.evaluate(() => window.__chartTest?.data().length ?? 0);
}

/**
 * The app's loading screen itself, which a pick or restore stays on from its own start until the bars it waits
 * for land: the full-window screen whose title stays "Loading market data" while its hint follows the stage, and
 * no second loading message drawn inside the chart frame below it.
 */
async function expectStartupWait(page: Page): Promise<void> {
  await expect(chartSection(page)).toHaveClass(/chart-section-waiting/);
  await expect(page.locator('.chart-overlay')).not.toBeVisible();
  const screen = loadingScreen(page);
  await expect(screen).toBeVisible();
  await expect(screen).toContainText('Loading market data');
  await expect(screen).toContainText(/Loading \S+ (data|ticks)…/);
  await expect(screen.locator('.loading-message')).toHaveCount(1);
  await expect(loadingMessage(page)).toHaveCount(1);
  // The screen covers the window in the window's own colour, so nothing behind it — a chart still switching, or
  // the one it replaces — can show through the blur while it waits.
  const backgroundColor = await screen.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(backgroundColor).not.toMatch(/rgba\(.*,\s*0?\.\d+\)/);
}

/** How many invocations of `cmd` carried `value` under `key`, to prove a repeated pick sends none. */
async function invokesOf(page: Page, cmd: string, key: string, value: string): Promise<number> {
  const invocations = await stubInvocations(page);
  return invocations.filter((invocation) => invocation.cmd === cmd && invocation.args[key] === value).length;
}

/** Opens the Timeframes menu and picks a row, which closes the menu again. */
async function pickFromMenu(page: Page, rowName: string): Promise<void> {
  await page.getByRole('button', { name: 'More timeframes' }).click();
  await page.getByRole('dialog', { name: 'Timeframes' }).getByRole('button', { name: rowName, exact: true }).click();
}

/** Picks `symbol` through the Search symbols dialog, where the stub's broker answers from `brokerSymbols`. */
async function pickSymbolThroughSearch(page: Page, symbol: string): Promise<void> {
  await page.getByRole('button', { name: 'Search symbols' }).click();
  const dialog = page.getByRole('dialog', { name: 'Search symbols' });
  await dialog.getByPlaceholder('Search symbol — e.g. NAS100').fill(symbol);
  // The dialog sends its query on a debounce timer, which the paused clock holds until it is advanced.
  await page.clock.runFor(SEARCH_DEBOUNCE_WAIT_MS);
  const row = dialog.locator('.search-result-row').filter({ hasText: symbol });
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(dialog).toBeHidden();
}

/** What a case needs the slow chart opened with, beyond the recorded ticks of its own symbol. */
type SlowChartOptions = { recordedTicks?: RecordedTicks[]; brokerSymbols?: BrokerSymbol[] };

/** The errors the page collected while a case ran. */
type PageErrors = Awaited<ReturnType<typeof gotoWithStub>>;

/** Opens the app with the stub answering every history and tick bars request late. */
async function openSlowApp(page: Page, options: SlowChartOptions = {}): Promise<PageErrors> {
  await pausePageClockAhead(page);
  return gotoWithStub(page, {
    historyDelayMs: ANSWER_DELAY_MS,
    recordedTicks: RECORDED_TICKS,
    ...options,
  });
}

/** Opens the chart with the stub answering late, and waits for its first bars. */
async function openSlowChart(page: Page, options: SlowChartOptions = {}): Promise<PageErrors> {
  const errors = await openSlowApp(page, options);
  await page.clock.runFor(ANSWER_DELAY_MS + 100);
  await expect.poll(() => barCount(page)).toBeGreaterThan(0);
  return errors;
}

/**
 * Opens the chart with the stub answering late and picks the 1 hour timeframe through its header button, leaving
 * that button's read on its way: the button, and the errors the page collected so far.
 */
async function openSlowChartLoadingHourly(page: Page): Promise<{ hourly: Locator; errors: PageErrors }> {
  const errors = await openSlowChart(page);
  const hourly = intervalButton(page, '1H');
  await hourly.click();
  return { hourly, errors };
}

/** The stub's ticks and broker entry for a case that moves the chart to `symbol`, its ticks priced apart. */
function configuredFor(symbol: string, description: string, firstPrice: number): SlowChartOptions {
  return {
    recordedTicks: [...RECORDED_TICKS, recordedTicksOf(symbol, firstPrice)],
    brokerSymbols: [brokerSymbolFixture(symbol, description)],
  };
}

test('a picked timeframe the chart has not drawn after three seconds spins until its bars arrive', async ({ page }) => {
  const { hourly, errors } = await openSlowChartLoadingHourly(page);

  await page.clock.runFor(SLOW_INTERVAL_MS - 100);
  await expect(hourly).toHaveAttribute('aria-busy', 'false');
  await expect(hourly.locator('.timeframe-spinner')).toHaveCount(0);

  await page.clock.runFor(200);
  await expect(hourly).toHaveAttribute('aria-busy', 'true');
  await expect(hourly.locator('.timeframe-spinner')).toHaveCount(1);
  await expect(hourly).toHaveAttribute('aria-pressed', 'false');

  await page.clock.runFor(ANSWER_DELAY_MS - SLOW_INTERVAL_MS);
  await expect(hourly).toHaveAttribute('aria-pressed', 'true');
  await expect(hourly).toHaveAttribute('aria-busy', 'false');
  await expect(hourly.locator('.timeframe-spinner')).toHaveCount(0);
  expectNoErrors(errors);
});

/**
 * How long, in real time, the spinner is left to turn between the two samples below: CSS animations do not follow
 * the page's paused clock, so only the passing wall clock can show that its rotation never stops.
 */
const SPIN_SAMPLE_MS = 300;

/** One CSS animation of the spinner: whether it plays, and how far into its cycle it has played in milliseconds. */
type SpinAnimation = { playState: string; currentTime: number };

/** How far into its cycle the spinner has played in `sample`, which must hold its one running animation. */
function spinProgressOf(sample: SpinAnimation[]): number {
  expect(sample).toHaveLength(1);
  expect(sample.at(0)?.playState).toBe('running');
  // The length above leaves that one animation there, so this never falls back to a still spinner.
  return sample.at(0)?.currentTime ?? 0;
}

/** How a loading button looks: the label's paint, and the keyframes and play state of the ring in its place. */
type LoadingLook = { labelColor: string; animationName: string; animationPlayState: string };

/** Reads that look off `loadingButton`, whose ring must be the spinner inside it. */
function loadingLookOf(loadingButton: Locator): Promise<LoadingLook> {
  return loadingButton.evaluate((button) => {
    const spinner = button.querySelector('.timeframe-spinner');
    const ringStyle = spinner === null ? null : getComputedStyle(spinner);
    return {
      labelColor: getComputedStyle(button).color,
      animationName: ringStyle?.animationName ?? '',
      animationPlayState: ringStyle?.animationPlayState ?? '',
    };
  });
}

test('a hovered loading timeframe keeps its label hidden and its ring spinning', async ({ page }) => {
  const { hourly, errors } = await openSlowChartLoadingHourly(page);

  await page.clock.runFor(SLOW_INTERVAL_MS + 100);
  await expect(hourly).toHaveAttribute('aria-busy', 'true');

  // The pointer must not paint the label back over the ring, which keeps turning underneath it.
  await hourly.hover();
  const hoveredLook = await loadingLookOf(hourly);
  expect(hoveredLook.labelColor).toBe('rgba(0, 0, 0, 0)');
  expect(hoveredLook.animationName).toBe('timeframe-spin');
  expect(hoveredLook.animationPlayState).toBe('running');

  const spinner = hourly.locator('.timeframe-spinner');
  const spinnerNode = await spinner.elementHandle();

  // The spinner turns with a CSS animation, whose state the paused page clock never advances.
  const sampleSpin = () =>
    spinner.evaluate((element) =>
      element.getAnimations().map((animation) => ({
        playState: animation.playState,
        currentTime: Number(animation.currentTime),
      })),
    );

  const spinning = spinProgressOf(await sampleSpin());
  await page.waitForTimeout(SPIN_SAMPLE_MS);
  const stillSpinning = spinProgressOf(await sampleSpin());
  expect(stillSpinning).toBeGreaterThan(spinning);
  expect(await spinnerNode.evaluate((element) => element.isConnected)).toBe(true);
  expectNoErrors(errors);
});

test('a tick interval picked from the menu shows its button at once and spins while its bars are read', async ({
  page,
}) => {
  const errors = await openSlowChart(page);

  await pickFromMenu(page, '1 tick');
  const oneTick = intervalButton(page, '1T');
  await expect(oneTick).toBeVisible();
  await expect(oneTick).toHaveAttribute('aria-busy', 'false');
  await expect(oneTick).toHaveAttribute('aria-pressed', 'false');

  await page.clock.runFor(SLOW_INTERVAL_MS + 100);
  await expect(oneTick).toHaveAttribute('aria-busy', 'true');

  await page.clock.runFor(ANSWER_DELAY_MS - SLOW_INTERVAL_MS);
  await expect(oneTick).toHaveAttribute('aria-pressed', 'true');
  await expect(oneTick).toHaveAttribute('aria-busy', 'false');
  expectNoErrors(errors);
});

/** A timeframe as the header names it, as the menu names it, and as the bridge reports it. */
type TimeframeChoice = { header: string; menuRow: string; wire: string };

/** One way of picking a timeframe, so the cases below need not repeat the steps per pick way. */
type PickWay = {
  name: string;
  pick: (page: Page, timeframe: TimeframeChoice) => Promise<void>;
};

/** The timeframe the chart has already drawn when these cases start. */
const SHOWN_TIMEFRAME: TimeframeChoice = { header: '5m', menuRow: '5 minutes', wire: 'M5' };

/** The timeframe whose first read the repeated pick below makes while it is still in flight. */
const LOADING_TIMEFRAME: TimeframeChoice = { header: '1H', menuRow: '1 hour', wire: 'H1' };

const PICK_WAYS: PickWay[] = [
  { name: 'a header button', pick: (page, timeframe) => intervalButton(page, timeframe.header).click() },
  { name: 'the menu', pick: (page, timeframe) => pickFromMenu(page, timeframe.menuRow) },
];

for (const way of PICK_WAYS) {
  test(`picking the shown or loading timeframe again through ${way.name} sends no new history request`, async ({
    page,
  }) => {
    const errors = await openSlowChart(page);
    const hourly = intervalButton(page, LOADING_TIMEFRAME.header);

    const drawnRequests = await invokesOf(page, 'request_history', 'timeframe', SHOWN_TIMEFRAME.wire);
    expect(drawnRequests).toBeGreaterThan(0);
    await way.pick(page, SHOWN_TIMEFRAME);
    await page.clock.runFor(NO_REQUEST_WAIT_MS);
    expect(await invokesOf(page, 'request_history', 'timeframe', SHOWN_TIMEFRAME.wire)).toBe(drawnRequests);

    await way.pick(page, LOADING_TIMEFRAME);
    await page.clock.runFor(LOADING_PICK_WAIT_MS);
    await way.pick(page, LOADING_TIMEFRAME);
    await page.clock.runFor(ANSWER_DELAY_MS);

    await expect(hourly).toHaveAttribute('aria-pressed', 'true');
    expect(await invokesOf(page, 'request_history', 'timeframe', LOADING_TIMEFRAME.wire)).toBe(1);
    expectNoErrors(errors);
  });
}

test('clicking a tick interval again while it loads or once shown restarts no read', async ({ page }) => {
  const errors = await openSlowChart(page);

  await pickFromMenu(page, '1 tick');
  await page.clock.runFor(LOADING_PICK_WAIT_MS);
  const oneTick = intervalButton(page, '1T');
  await oneTick.click();
  await page.clock.runFor(ANSWER_DELAY_MS);
  await expect(oneTick).toHaveAttribute('aria-pressed', 'true');

  await oneTick.click();
  await page.clock.runFor(NO_REQUEST_WAIT_MS);
  expect(await invokesOf(page, 'show_chart_tick_bars', 'interval', 'T1')).toBe(1);
  expectNoErrors(errors);
});

test('a non-favourite interval sits at the end of the header, next to the menu', async ({ page }) => {
  const errors = await openSlowChart(page);

  await pickFromMenu(page, '2 hours');

  const headerLabelsAfterPick = ['1m', '5m', '15m', '1H', '4H', '1D', '1M', '2H'];

  // Picked and still loading, the non-favourite already sits next to the menu.
  await expect(headerButtons(page)).toHaveText(headerLabelsAfterPick);

  await page.clock.runFor(ANSWER_DELAY_MS);

  await expect(headerButtons(page)).toHaveText(headerLabelsAfterPick);
  await expect(intervalButton(page, '2H')).toHaveAttribute('aria-pressed', 'true');
  expectNoErrors(errors);
});

/** The header labels once the interval picked last, a non-favourite, owns the one extra button. */
const HEADER_LABELS_WITH_THREE_HOURS = ['1m', '5m', '15m', '1H', '4H', '1D', '1M', '3H'];

test('picking another non-favourite interval replaces the current one at once and spins only while it is slow', async ({
  page,
}) => {
  const errors = await openSlowChart(page);

  await pickFromMenu(page, '2 hours');
  await page.clock.runFor(ANSWER_DELAY_MS);
  await expect(intervalButton(page, '2H')).toHaveAttribute('aria-pressed', 'true');

  await pickFromMenu(page, '3 hours');
  const threeHours = intervalButton(page, '3H');

  await expect(headerButtons(page)).toHaveText(HEADER_LABELS_WITH_THREE_HOURS);
  await expect(threeHours).toHaveAttribute('aria-busy', 'false');
  await expect(threeHours).toHaveAttribute('aria-pressed', 'false');

  await page.clock.runFor(SLOW_INTERVAL_MS + 100);
  await expect(threeHours).toHaveAttribute('aria-busy', 'true');
  await expect(headerButtons(page)).toHaveText(HEADER_LABELS_WITH_THREE_HOURS);

  await page.clock.runFor(ANSWER_DELAY_MS - SLOW_INTERVAL_MS);
  await expect(threeHours).toHaveAttribute('aria-pressed', 'true');
  await expect(threeHours).toHaveAttribute('aria-busy', 'false');
  await expect(headerButtons(page)).toHaveText(HEADER_LABELS_WITH_THREE_HOURS);
  expectNoErrors(errors);
});

/** How long a pushed live candle waits for the frame that draws it. */
const LIVE_BAR_FRAME_MS = 100;

/** A little past an answer's own delay, so a timer due on that boundary has fired. */
const ANSWER_MARGIN_MS = 100;

/** The live candle of the timeframe picked again below: its close is what proves the chart drew it. */
const LIVE_BAR: Candle = {
  timeMs: STUB_NOW,
  open: '1.0854',
  high: '1.1001',
  low: '1.0848',
  close: '1.0999',
  tickVolume: 130,
  spread: 2,
  realVolume: 130,
};

/** The close of the bar the chart draws last, or null while it draws none. */
async function newestClose(page: Page): Promise<number | null> {
  return page.evaluate(() => window.__chartTest?.data().at(-1)?.close ?? null);
}

/**
 * The window of a timeframe picked while a tick interval takes the chart is never drawn, but it does answer
 * its request: with that wait left open, the pick stays loading for ever, the repeated-pick guard then
 * swallows every later pick of the same timeframe, and the adapter keeps the series reserved so its next
 * window is not even dispatched. The chart holds the tick interval — or nothing at all, once its read stops —
 * while the price lines keep moving, and every live candle of the MT5 series is rejected on the way.
 */
test('a timeframe whose window the tick interval dropped draws when it is picked again', async ({ page }) => {
  const errors = await openSlowChart(page);

  // The 1 hour window is still on its way when the tick interval takes the chart.
  await intervalButton(page, '1H').click();
  await page.clock.runFor(LOADING_PICK_WAIT_MS);
  await pickFromMenu(page, '1 tick');
  await page.clock.runFor(ANSWER_DELAY_MS + ANSWER_MARGIN_MS);
  await expect(intervalButton(page, '1T')).toHaveAttribute('aria-pressed', 'true');

  // Picking that timeframe again is a pick of its own, and its live candles draw on it.
  await intervalButton(page, '1H').click();
  await page.clock.runFor(ANSWER_DELAY_MS + ANSWER_MARGIN_MS);
  await expect(intervalButton(page, '1H')).toHaveAttribute('aria-pressed', 'true');

  await pushEvent(page, 'bar-update', { symbol: 'EURUSD', timeframe: 'H1', candle: LIVE_BAR });
  await page.clock.runFor(LIVE_BAR_FRAME_MS);
  await expect.poll(() => newestClose(page)).toBe(1.0999);
  expectNoErrors(errors);
});

/** How far past the recorded ticks the live quotes below sit, so the ticks they stand for open a bar each. */
const LIVE_TICK_OFFSET_MS = 1000;

/** The bid of that live quote, which is the close of the bar it opens. */
const LIVE_TICK_BID = 1.0999;

/** The tick a live quote of `bid` stands for, recorded so the read behind the quote takes it as its own. */
function liveTickOf(bid: number): IndicatorTick {
  const price = bid.toFixed(4);
  return { timeMs: STUB_NOW + LIVE_TICK_OFFSET_MS, bid: price, ask: price, last: price, volume: 1 };
}

/** The chart symbol's feed with that live tick after its recorded ones, which the cases below open with. */
function ticksWithLiveTick(bid: number): RecordedTicks[] {
  return [{ ...CHART_TICKS, ticks: [...CHART_TICKS.ticks, liveTickOf(bid)] }];
}

/**
 * Picking another tick interval leaves the shown interval's bars on screen until the new read's opening draw
 * replaces them, and they must keep taking the live ticks until then: dropped early, the candles freeze while
 * the price lines keep moving.
 */
test('the shown tick interval keeps drawing live ticks while another one loads', async ({ page }) => {
  const errors = await openSlowChart(page, { recordedTicks: ticksWithLiveTick(LIVE_TICK_BID) });

  await pickFromMenu(page, '1 tick');
  await page.clock.runFor(ANSWER_DELAY_MS + ANSWER_MARGIN_MS);
  const oneTick = intervalButton(page, '1T');
  await expect(oneTick).toHaveAttribute('aria-pressed', 'true');

  // The 10 ticks read answers only after its own delay, so the 1 tick bars are still the ones on screen.
  await pickFromMenu(page, '10 ticks');
  await page.clock.runFor(LOADING_PICK_WAIT_MS);
  await pushEvent(page, 'quote-update', eurusdQuote(STUB_NOW + LIVE_TICK_OFFSET_MS, String(LIVE_TICK_BID)));
  await page.clock.runFor(LIVE_BAR_FRAME_MS);

  await expect.poll(() => newestClose(page)).toBe(LIVE_TICK_BID);
  // The picked 10 ticks owns the one extra header button in place of the 1 tick one it replaced.
  await expect(intervalButton(page, '10T')).toHaveAttribute('aria-pressed', 'false');

  await page.clock.runFor(ANSWER_DELAY_MS);
  await expect(intervalButton(page, '10T')).toHaveAttribute('aria-pressed', 'true');
  expectNoErrors(errors);
});

/** The interval picked below, whose read finds fewer ticks than the whole bar it needs. */
const FORMING_BAR_TIMEFRAME: TimeframeChoice = { header: '100T', menuRow: '100 ticks', wire: 'T100' };

/** The bid of the live quote pushed below, which becomes the close of the forming bar it extends. */
const FORMING_BAR_LIVE_TICK_BID = 1.09;

/**
 * A read that ends short of a whole bar draws the ticks it found as that interval's one forming bar, so the
 * pick lands, its button stops loading, and the live ticks that follow extend that bar rather than open another.
 */
test('a tick interval with fewer ticks than one bar shows them as its forming bar', async ({ page }) => {
  const errors = await openSlowChart(page, { recordedTicks: ticksWithLiveTick(FORMING_BAR_LIVE_TICK_BID) });

  await pickFromMenu(page, '1 tick');
  await page.clock.runFor(ANSWER_DELAY_MS + ANSWER_MARGIN_MS);

  await pickFromMenu(page, FORMING_BAR_TIMEFRAME.menuRow);
  await page.clock.runFor(ANSWER_DELAY_MS + ANSWER_MARGIN_MS);

  const formingBarInterval = intervalButton(page, FORMING_BAR_TIMEFRAME.header);
  await expect(formingBarInterval).toHaveAttribute('aria-pressed', 'true');
  await expect(formingBarInterval).toHaveAttribute('aria-busy', 'false');
  await expect.poll(() => barCount(page)).toBe(1);
  await expect.poll(() => newestClose(page)).toBe(lastTickPriceOf(FIRST_TICK_PRICE));

  await pushEvent(
    page,
    'quote-update',
    eurusdQuote(STUB_NOW + LIVE_TICK_OFFSET_MS, FORMING_BAR_LIVE_TICK_BID.toFixed(4)),
  );
  await page.clock.runFor(LIVE_BAR_FRAME_MS);
  await expect.poll(() => barCount(page)).toBe(1);
  await expect.poll(() => newestClose(page)).toBe(FORMING_BAR_LIVE_TICK_BID);
  expectNoErrors(errors);
});

/**
 * A read that finds no tick at all has nothing to draw, so it ends the pick with a chart error instead of
 * leaving the interval's button spinning for ever.
 */
test('a tick interval with no tick at all ends its pick with an error', async ({ page }) => {
  await openSlowChart(page, { recordedTicks: [] });

  await pickFromMenu(page, '10 ticks');
  await page.clock.runFor(ANSWER_DELAY_MS + ANSWER_MARGIN_MS);

  await expect(page.getByText('No ticks were found for this interval.')).toBeVisible();
  const spinningButtons = page.getByRole('group', { name: 'Chart timeframe' }).locator('[aria-busy="true"]');
  await expect(spinningButtons).toHaveCount(0);
});

/** How long the screen's fade-out keeps it in the window after the bars it waited for have landed. */
const SCREEN_FADE_MS = 400;

/** How long the window of the picked symbol and the tick read it starts need, the window answering first. */
const SWITCH_ANSWERS_MS = 2 * ANSWER_DELAY_MS + ANSWER_MARGIN_MS;

/**
 * The wait from the old symbol's answer to the picked symbol's window answer: that window was requested once
 * the tick read had spent SLOW_INTERVAL_MS and a search debounce, and answers one delay later.
 */
const PICKED_WINDOW_WAIT_MS = SLOW_INTERVAL_MS + SEARCH_DEBOUNCE_WAIT_MS;

/**
 * The wait from the loading screen's last read to the chart it hands over to: the waited-for symbol's own reads
 * answer, the screen fades its blur off the drawn chart, and the chart then names `symbol` and closes at the last
 * tick of the ticks starting at `firstTickPrice`.
 */
async function expectChartRevealedAfterLoading(page: Page, symbol: string, firstTickPrice: number): Promise<void> {
  await page.clock.runFor(SWITCH_ANSWERS_MS);
  await expect(waitNotice(page)).toBeEmpty();
  // The screen fades its blur off the drawn chart before it leaves the window.
  await page.clock.runFor(SCREEN_FADE_MS);
  await expect(loadingMessage(page)).not.toBeVisible();
  await expect(heading(page)).toHaveText(symbol);
  await expect.poll(() => newestClose(page)).toBe(lastTickPriceOf(firstTickPrice));
}

/**
 * A switch made while a tick interval is still loading leaves a read of the old symbol on its way, and the
 * switch must drop it: drawn, its opening draw puts that symbol's bars — and its heading — back on the chart,
 * so the switch looks reverted even though the new symbol's own read was asked for.
 */
test('switching symbol while a tick interval loads lands on the new symbol', async ({ page }) => {
  const errors = await openSlowChart(
    page,
    configuredFor(SWITCHED_SYMBOL, 'Great Britain Pound vs US Dollar', SWITCHED_SYMBOL_FIRST_TICK_PRICE),
  );
  const barsBeforeTheSwitch = await newestClose(page);
  expect(barsBeforeTheSwitch).toBeGreaterThan(0);

  // The 1 tick read is still on its way when the user picks the other symbol: its answer is due later.
  await pickFromMenu(page, '1 tick');
  await page.clock.runFor(SLOW_INTERVAL_MS);
  await pickSymbolThroughSearch(page, SWITCHED_SYMBOL);

  // From the pick itself the chart shows the app's startup view, and it never leaves it on the way: the old
  // symbol's bars are gone rather than dimmed under an overlay, and no tick copy ever replaces the startup one.
  await expectStartupWait(page);

  // The old symbol's read answers first and changes nothing on screen. The search spent SEARCH_DEBOUNCE_WAIT_MS
  // before that read's answer, so that much less of the wait is left.
  await page.clock.runFor(ANSWER_DELAY_MS - SLOW_INTERVAL_MS + ANSWER_MARGIN_MS - SEARCH_DEBOUNCE_WAIT_MS);
  await expectStartupWait(page);

  // The picked symbol's window lands here, before its own tick read, and the screen stays the one it started on.
  await page.clock.runFor(PICKED_WINDOW_WAIT_MS);
  await expectStartupWait(page);

  // The new symbol's own reads only start at the pick, which that same wait moved later, so this one is unchanged.
  await expectChartRevealedAfterLoading(page, SWITCHED_SYMBOL, SWITCHED_SYMBOL_FIRST_TICK_PRICE);
  expectNoErrors(errors);
});

/** The symbol whose saved tick chart is restored below, and the first price of its recorded ticks. */
const RESTORED_SYMBOL = 'NAS100';
const RESTORED_SYMBOL_FIRST_TICK_PRICE = 0.98;

/** The saved window the restore reopens: another symbol than the session's default, on a tick interval. */
const RESTORED_WINDOW = { symbol: RESTORED_SYMBOL, timeframe: 'T1' };

/** How long a restored window takes to land, after which its own tick read still waits a full delay. */
const RESTORED_WINDOW_WAIT_MS = ANSWER_DELAY_MS + ANSWER_MARGIN_MS;

/** Opens the app with the stub answering late and `RESTORED_SYMBOL`'s saved tick chart waiting to reopen. */
function openRestoredTickChart(page: Page): Promise<PageErrors> {
  return openSlowApp(page, configuredFor(RESTORED_SYMBOL, 'US Tech 100', RESTORED_SYMBOL_FIRST_TICK_PRICE));
}

/**
 * A restored tick chart of `symbol` waits exactly like the app's startup screen — the section waiting, no chart
 * panel, no overlay box, no controls, the startup copy alone — from the restore until its own tick bars land: the
 * session's default symbol's bars must never stand in for them, and no other screen may blink between.
 */
async function expectRestoredTickChart(
  page: Page,
  symbol: string,
  firstTickPrice: number,
  errors: PageErrors,
): Promise<void> {
  // As soon as the restore starts, and still when its window lands: one unchanging screen.
  await expectStartupWait(page);
  await page.clock.runFor(RESTORED_WINDOW_WAIT_MS);
  await expectStartupWait(page);

  await expectChartRevealedAfterLoading(page, symbol, firstTickPrice);
  expectNoErrors(errors);
}

/** The window of another symbol's tick chart the restore reopens, whose bars the default symbol's own never are. */
test('a restored tick chart of another symbol draws nothing until its own bars land', async ({ page }) => {
  await seedSavedSelection(page, { [STUB_ACCOUNT_KEY]: RESTORED_WINDOW });
  const errors = await openRestoredTickChart(page);

  await expectRestoredTickChart(page, RESTORED_SYMBOL, RESTORED_SYMBOL_FIRST_TICK_PRICE, errors);
});

/**
 * A restored tick chart of the symbol already on screen has no window to settle its pick: only its own read's
 * opening draw does, so the loading screen must wait for those bars instead of leaving the ones on screen.
 */
test('a restored tick chart of the same symbol keeps the loading screen until its own bars land', async ({ page }) => {
  const symbol = 'EURUSD';
  const description = 'Euro vs US Dollar';
  await seedSavedSelection(page, { [STUB_ACCOUNT_KEY]: { symbol, timeframe: 'T1' } });
  const errors = await openSlowApp(page, {
    ...configuredFor(symbol, description, FIRST_TICK_PRICE),
    brokerSymbols: [brokerSymbolFixture(symbol, description)],
  });

  await expectRestoredTickChart(page, symbol, FIRST_TICK_PRICE, errors);
});

/** The base of the window the restarted session's own first answer draws. */
const NEW_SESSION_WINDOW_BASE = 1.2;

/** The close of that window's newest bar, which tells it from the one the chart opened with. */
const NEW_SESSION_CLOSE = 1.2005;

/**
 * A session that starts over keeps the run's tick bar source: the tick interval picked after it must still reach
 * the host and draw its bars, instead of only spinning — and asking nothing — until the app restarts.
 */
test('a tick interval picked after the session started over reaches the host', async ({ page }) => {
  const errors = await openSlowChart(page);

  // The bridge announces another account without a separate disconnected status, as a reconnect does.
  await pushNewSessionBridgeStatus(page);
  await pushEvent(page, 'market-snapshot', {
    symbol: 'EURUSD',
    timeframe: 'M5',
    complete: true,
    candles: windowCandles(10, NEW_SESSION_WINDOW_BASE),
  });
  await expect.poll(() => newestClose(page)).toBe(NEW_SESSION_CLOSE);

  await pickFromMenu(page, '1 tick');
  await page.clock.runFor(ANSWER_DELAY_MS + ANSWER_MARGIN_MS);

  expect(await invokesOf(page, 'show_chart_tick_bars', 'interval', 'T1')).toBe(1);
  await expect.poll(() => newestClose(page)).toBe(lastTickPriceOf(FIRST_TICK_PRICE));
  expectNoErrors(errors);
});
