import { expect, test } from '@playwright/test';

import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { TimeModel } from '../src/features/chart/engine/bars/timeModel';
import { SyncedView, type ShownRange, type SyncedViewPane } from '../src/features/chart/engine/viewport/syncedView';

const FIVE_MINUTES_SECONDS = 300;
/** Slots a pane shows at once, which is also the size of one older page. */
const SLOTS_PER_PAGE = 8;
/** 09:00 UTC on Tuesday 2 January 2024: a plain intraday bar with no session edge near it. */
const FIRST_BAR_SECONDS = Date.UTC(2024, 0, 2, 9, 0) / 1000;
const WEEKEND_GAP_SECONDS = 49 * 60 * 60;
const BARS_BEFORE_GAP = 4;
const BARS_AFTER_GAP = 3;

function barTime(slot: number): number {
  return FIRST_BAR_SECONDS + slot * FIVE_MINUTES_SECONDS;
}

/** The whole slots a follower asks to see, named by the times they open at. */
function slotRange(first: number, last: number): ShownRange {
  return { fromSeconds: barTime(first), toSeconds: barTime(last) };
}

function makeBar(timeSeconds: number): RenderBar {
  return { time: timeSeconds, open: 4200, high: 4206, low: 4194, close: 4202, volume: 120 };
}

/** Whole bars opening every 300 seconds from `firstTime`. */
function barsFrom(firstTime: number, count: number): RenderBar[] {
  return Array.from({ length: count }, (_, index) => makeBar(firstTime + index * FIVE_MINUTES_SECONDS));
}

function barsAtSlots(firstSlot: number, count: number): RenderBar[] {
  return barsFrom(barTime(firstSlot), count);
}

/** A pane that records what it was asked to do and moves the view it reports. */
class FakePane implements SyncedViewPane {
  readonly bars: TimeModel;
  visible: { from: number; to: number };
  evenTimeAxis = true;
  olderEnded = false;
  olderRequests = 0;
  shownSpans: { first: number; last: number }[] = [];
  centredSlots: number[] = [];
  private readonly barList: RenderBar[];

  constructor(barList: RenderBar[]) {
    this.barList = barList;
    this.visible = { from: 0, to: barList.length - 1 };
    this.bars = {
      bars: barList,
      timeframe: 'M5',
      intervalSeconds: FIVE_MINUTES_SECONDS,
      lastBar: () => barList[barList.length - 1],
    };
  }

  visibleRange(): { from: number; to: number } {
    return this.visible;
  }

  mostSlots(): number {
    return SLOTS_PER_PAGE;
  }

  showSlots(first: number, last: number): void {
    this.shownSpans.push({ first, last });
    this.visible = { from: first, to: last };
  }

  centreSlot(slot: number): void {
    this.centredSlots.push(slot);
    const halfSpan = (this.visible.to - this.visible.from) / 2;
    this.visible = { from: slot - halfSpan, to: slot + halfSpan };
  }

  hasEvenTimeAxis(): boolean {
    return this.evenTimeAxis;
  }

  requestOlder(): void {
    this.olderRequests += 1;
  }

  olderBarsEnded(): boolean {
    return this.olderEnded;
  }

  appendBars(count: number): void {
    this.barList.push(...barsAtSlots(this.barList.length, count));
  }

  /** Prepends older bars the way an answered page fills the front of the series. */
  prependOlderBars(count: number): void {
    this.barList.unshift(...barsFrom(this.barList[0].time - count * FIVE_MINUTES_SECONDS, count));
    // The pane keeps showing the same bars, which have all moved right by the prepended page.
    this.visible = { from: this.visible.from + count, to: this.visible.to + count };
  }
}

function viewWithBars(barCount: number): { pane: FakePane; view: SyncedView } {
  const pane = new FakePane(barsAtSlots(0, barCount));
  return { pane, view: new SyncedView(pane) };
}

/** The slots the pane was asked to show, as `first-last` text such as `2-5`. */
function shownSlots(pane: FakePane): string[] {
  return pane.shownSpans.map(({ first, last }) => `${first}-${last}`);
}

/** A view of one page of bars whose pane shows these slots. */
function viewShowing(first: number, last: number): { pane: FakePane; view: SyncedView } {
  const { pane, view } = viewWithBars(SLOTS_PER_PAGE);
  pane.visible = { from: first, to: last };
  return { pane, view };
}

/** A twelve-bar view following slots 2-5 once the live edge appended a bar and moved its view. */
function viewAfterNewBar(): { pane: FakePane; view: SyncedView } {
  const { pane, view } = viewWithBars(12);
  view.followRange(slotRange(2, 5));
  pane.appendBars(1);
  // A chart that follows the live edge moves its view when a bar arrives.
  pane.visible = { from: 3, to: 6 };
  return { pane, view };
}

/** Slots 0-3, a 49 hour weekend gap, then three more bars, in a pane that shows them all. */
function viewAcrossWeekendGap(): { bars: RenderBar[]; pane: FakePane; view: SyncedView } {
  const beforeGap = barsAtSlots(0, BARS_BEFORE_GAP);
  const reopenSeconds = beforeGap[BARS_BEFORE_GAP - 1].time + WEEKEND_GAP_SECONDS;
  const bars = [...beforeGap, ...barsFrom(reopenSeconds, BARS_AFTER_GAP)];
  const pane = new FakePane(bars);
  return { bars, pane, view: new SyncedView(pane) };
}

/** The times a view reports when these slots are clicked. */
function clickedTimes(view: SyncedView, slots: number[]): number[] {
  const picked: number[] = [];
  view.onMomentPicked = (timeSeconds) => {
    picked.push(timeSeconds);
  };
  slots.forEach((slot) => view.slotClicked(slot));
  return picked;
}

/** Answers one pending older page: bars arrive at the front and the view reacts to the new bars. */
function answerOlderPage(pane: FakePane, view: SyncedView, count: number): void {
  pane.prependOlderBars(count);
  view.barsChanged();
}

/** The pane has asked for an older page `requests` times and is still waiting for it to arrive. */
function expectWaitingForOlderPage(pane: FakePane, requests: number): void {
  expect(pane.olderRequests).toBe(requests);
  expect(pane.centredSlots).toEqual([]);
}

test('shownRange covers the whole slots inside a fractional visible range', () => {
  const { view } = viewShowing(1.5, 4.25);
  expect(view.shownRange()).toEqual({ fromSeconds: barTime(2), toSeconds: barTime(4) });
});

test('shownRange names an empty future slot at the right edge', () => {
  const { view } = viewShowing(6.5, 9.9);
  expect(view.shownRange()).toEqual({ fromSeconds: barTime(7), toSeconds: barTime(9) });
});

test('shownRange is null without an even time axis', () => {
  const { pane, view } = viewShowing(0, 8);
  pane.evenTimeAxis = false;
  expect(view.shownRange()).toBeNull();
});

test('a moment already fully on screen moves nothing and is done', () => {
  const { pane, view } = viewShowing(0, 8);
  view.goToMoment(barTime(5) + 60);
  pane.visible = { from: 20, to: 28 };
  view.barsChanged();
  expect(pane.centredSlots).toEqual([]);
});

test('a moment off screen is centred', () => {
  const { pane, view } = viewShowing(0, 4);
  view.goToMoment(barTime(6) + 30);
  expect(pane.centredSlots).toEqual([6]);
});

test('a moment before the oldest bar waits for a page and is centred once it arrives', () => {
  const { pane, view } = viewWithBars(4);
  view.goToMoment(barTime(0) - 1000);
  expectWaitingForOlderPage(pane, 1);

  answerOlderPage(pane, view, 2);
  expectWaitingForOlderPage(pane, 2);

  answerOlderPage(pane, view, 2);
  expect(pane.olderRequests).toBe(2);
  expect(pane.centredSlots).toEqual([0]);
});

test('a moment before the oldest bar settles on slot 0 when older bars ended', () => {
  const { pane, view } = viewShowing(4, 8);
  pane.olderEnded = true;
  view.goToMoment(barTime(0) - 1000);
  expect(pane.olderRequests).toBe(0);
  expect(pane.centredSlots).toEqual([0]);
});

test('a range that fits is shown whole', () => {
  const { pane, view } = viewWithBars(12);
  view.followRange(slotRange(2, 5));
  expect(pane.shownSpans).toEqual([{ first: 2, last: 5 }]);
  expect(pane.olderRequests).toBe(0);
});

test('a range wider than the pane keeps its end and asks for no page', () => {
  const { pane, view } = viewWithBars(20);
  view.followRange(slotRange(1, 15));
  expect(pane.shownSpans).toEqual([{ first: 8, last: 15 }]);
  expect(pane.olderRequests).toBe(0);
});

test('a range reaching before the oldest bar asks for a page and shows nothing yet', () => {
  const { pane, view } = viewWithBars(4);
  view.followRange({ fromSeconds: barTime(0) - 900, toSeconds: barTime(3) });
  expect(pane.olderRequests).toBe(1);
  expect(pane.shownSpans).toEqual([]);
});

test('a one-shot range pages older history, frames the range and does not follow a later bar', () => {
  const { pane, view } = viewWithBars(4);
  view.showRange({ fromSeconds: barTime(0) - 900, toSeconds: barTime(3) });
  expect(pane.olderRequests).toBe(1);
  expect(pane.shownSpans).toEqual([]);

  answerOlderPage(pane, view, 4);
  expect(pane.shownSpans).toEqual([{ first: 1, last: 7 }]);

  // The range was asked for once, so a bar arriving later leaves the pane where the user left it.
  pane.appendBars(1);
  pane.visible = { from: 0, to: 9 };
  view.barsChanged();
  expect(pane.shownSpans).toEqual([{ first: 1, last: 7 }]);
});

test('asking for the same range twice frames it again', () => {
  const { pane, view } = viewWithBars(12);

  view.showRange(slotRange(2, 5));
  view.showRange(slotRange(2, 5));

  expect(shownSlots(pane)).toEqual(['2-5', '2-5']);
});

test('the followed range is shown again after a bar is appended', () => {
  const { pane, view } = viewAfterNewBar();
  view.barsChanged();
  expect(shownSlots(pane)).toEqual(['2-5', '2-5']);
});

test('the followed range is dropped once the user takes the view', () => {
  const { pane, view } = viewAfterNewBar();
  view.viewTaken();
  view.barsChanged();
  expect(shownSlots(pane)).toEqual(['2-5']);
});

test('followRange(null) stops following', () => {
  const { pane, view } = viewWithBars(12);
  view.followRange(slotRange(2, 5));
  view.followRange(null);
  pane.visible = { from: 4, to: 9 };
  view.barsChanged();
  expect(pane.shownSpans).toEqual([{ first: 2, last: 5 }]);
});

test('a moment set before any bar is applied when bars arrive', () => {
  const { pane, view } = viewWithBars(0);
  view.goToMoment(barTime(7));
  expect(pane.centredSlots).toEqual([]);
  pane.appendBars(5);
  pane.visible = { from: 0, to: 5 };
  view.barsChanged();
  expect(pane.centredSlots).toEqual([7]);
});

test('onRangeShown tells an unchanged range once', () => {
  const { view } = viewShowing(1.5, 4.25);
  const told: ShownRange[] = [];
  view.onRangeShown = (range) => {
    told.push(range);
  };
  view.viewportChanged();
  view.viewportChanged();
  expect(told).toEqual([{ fromSeconds: barTime(2), toSeconds: barTime(4) }]);
});

test('slotClicked picks bar and future times and nothing before the first bar', () => {
  const { view } = viewWithBars(SLOTS_PER_PAGE);
  expect(clickedTimes(view, [3, 11, -1])).toEqual([barTime(3), barTime(11)]);
});

test('shownRange names each bar its own time across a weekend gap', () => {
  const { pane, view, bars } = viewAcrossWeekendGap();
  pane.visible = { from: 2, to: 5 };
  expect(view.shownRange()).toEqual({ fromSeconds: bars[2].time, toSeconds: bars[5].time });
});

test('slotClicked names a bar its own time after a weekend gap', () => {
  const { view, bars } = viewAcrossWeekendGap();
  expect(clickedTimes(view, [5])).toEqual([bars[5].time]);
});

test('a followed range after a weekend gap shows the slots of those bars', () => {
  const { pane, view, bars } = viewAcrossWeekendGap();
  view.followRange({ fromSeconds: bars[4].time, toSeconds: bars[6].time });
  expect(pane.shownSpans).toEqual([{ first: 4, last: 6 }]);
});

test('a moment inside a weekend gap goes to the last bar before it', () => {
  const { pane, view, bars } = viewAcrossWeekendGap();
  pane.visible = { from: 4, to: 6 };
  view.goToMoment(bars[3].time + WEEKEND_GAP_SECONDS / 2);
  expect(pane.centredSlots).toEqual([3]);
});

test('a moment on the last fully visible slot moves nothing', () => {
  const { pane, view } = viewShowing(0, 4);
  view.goToMoment(barTime(4) + 60);
  expect(pane.centredSlots).toEqual([]);
});

test('a moment on the slot after the last fully visible one is centred', () => {
  const { pane, view } = viewShowing(0, 4);
  view.goToMoment(barTime(5) + 60);
  expect(pane.centredSlots).toEqual([5]);
});

test('a repeated range with floating point drift does not show the slots again', () => {
  const { pane, view } = viewWithBars(12);
  view.followRange(slotRange(2, 5));
  pane.visible = { from: 2 + 1e-9, to: 5 - 1e-9 };
  view.barsChanged();
  expect(pane.shownSpans).toEqual([{ first: 2, last: 5 }]);
});
