import { expect, test } from '@playwright/test';

import type { RenderBar } from '../src/features/chart/engine/bars/renderBar';
import type { TimeModel } from '../src/features/chart/engine/bars/timeModel';
import { SyncedView, type ShownRange, type SyncedViewPane } from '../src/features/chart/engine/viewport/syncedView';

const FIVE_MINUTES_SECONDS = 300;
/** 09:00 UTC on Tuesday 2 January 2024: a plain intraday bar with no session edge near it. */
const FIRST_BAR_SECONDS = Date.UTC(2024, 0, 2, 9, 0) / 1000;

/** Opening time of a slot of this M5 series: the bars are whole 300 second steps. */
function barTime(slot: number): number {
  return FIRST_BAR_SECONDS + slot * FIVE_MINUTES_SECONDS;
}

/** A follower's request for a range: the whole slots it wants, named by the times they open at. */
function slotRange(first: number, last: number): ShownRange {
  return { fromSeconds: barTime(first), toSeconds: barTime(last) };
}

function makeBar(timeSeconds: number): RenderBar {
  return { time: timeSeconds, open: 4200, high: 4206, low: 4194, close: 4202, volume: 120 };
}

/** Whole M5 bars opening every 300 seconds from `firstTime`. */
function barsFrom(firstTime: number, count: number): RenderBar[] {
  return Array.from({ length: count }, (_, index) => makeBar(firstTime + index * FIVE_MINUTES_SECONDS));
}

/** Bars of this M5 series, one per whole slot from `firstSlot` onward. */
function barsAtSlots(firstSlot: number, count: number): RenderBar[] {
  return barsFrom(barTime(firstSlot), count);
}

/** Older bars filling the page in front of a series whose oldest bar opened at `oldestTime`. */
function olderBarsBefore(oldestTime: number, count: number): RenderBar[] {
  return barsFrom(oldestTime - count * FIVE_MINUTES_SECONDS, count);
}

const WEEKEND_GAP_SECONDS = 49 * 60 * 60;
const BARS_BEFORE_GAP = 4;
const BARS_AFTER_GAP = 3;

/** Bars across a weekend: slots 0-3, then a 49 hour gap and three more M5 bars. */
function barsAcrossWeekendGap(): RenderBar[] {
  const beforeGap = barsAtSlots(0, BARS_BEFORE_GAP);
  const reopenSeconds = beforeGap[BARS_BEFORE_GAP - 1].time + WEEKEND_GAP_SECONDS;
  return [...beforeGap, ...barsFrom(reopenSeconds, BARS_AFTER_GAP)];
}

interface SlotSpan {
  readonly first: number;
  readonly last: number;
}

/** A pane that records what it was asked to do and moves the view it reports. */
class FakePane implements SyncedViewPane {
  readonly bars: TimeModel;
  visible: { from: number; to: number } | null;
  capacity: number;
  evenTimeAxis = true;
  olderEnded = false;
  olderRequests = 0;
  shownSpans: SlotSpan[] = [];
  centredSlots: number[] = [];
  private readonly barList: RenderBar[];

  constructor(barList: RenderBar[], capacity: number) {
    this.barList = barList;
    this.capacity = capacity;
    this.visible = { from: 0, to: barList.length - 1 };
    this.bars = {
      bars: barList,
      timeframe: 'M5',
      intervalSeconds: FIVE_MINUTES_SECONDS,
      lastBar: () => barList[barList.length - 1],
    };
  }

  visibleRange(): { from: number; to: number } | null {
    return this.visible;
  }

  mostSlots(): number {
    return this.capacity;
  }

  showSlots(first: number, last: number): void {
    this.shownSpans.push({ first, last });
    this.visible = { from: first, to: last };
  }

  centreSlot(slot: number): void {
    this.centredSlots.push(slot);
    const span = this.visible === null ? this.capacity : this.visible.to - this.visible.from;
    const halfSpan = span / 2;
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
    this.barList.unshift(...olderBarsBefore(this.barList[0].time, count));
    // The pane keeps showing the same bars, which have all moved right by the prepended page.
    if (this.visible !== null) {
      this.visible = { from: this.visible.from + count, to: this.visible.to + count };
    }
  }
}

function viewWithBars(barCount: number, capacity: number): { pane: FakePane; view: SyncedView } {
  return viewWithBarList(barsAtSlots(0, barCount), capacity);
}

function viewWithBarList(bars: RenderBar[], capacity: number): { pane: FakePane; view: SyncedView } {
  const pane = new FakePane(bars, capacity);
  return { pane, view: new SyncedView(pane) };
}

/** Answers one pending older page: bars arrive at the front and the view reacts to the new bars. */
function answerOlderPage(pane: FakePane, view: SyncedView, count: number): void {
  pane.prependOlderBars(count);
  view.barsChanged();
}

test('shownRange covers the whole slots inside a fractional visible range', () => {
  const { pane, view } = viewWithBars(8, 8);
  pane.visible = { from: 1.5, to: 4.25 };
  expect(view.shownRange()).toEqual({ fromSeconds: barTime(2), toSeconds: barTime(4) });
});

test('shownRange names an empty future slot at the right edge', () => {
  const { pane, view } = viewWithBars(8, 8);
  pane.visible = { from: 6.5, to: 9.9 };
  expect(view.shownRange()).toEqual({ fromSeconds: barTime(7), toSeconds: barTime(9) });
});

test('shownRange is null without an even time axis', () => {
  const { pane, view } = viewWithBars(8, 8);
  pane.visible = { from: 0, to: 8 };
  pane.evenTimeAxis = false;
  expect(view.shownRange()).toBeNull();
});

test('a moment already fully on screen moves nothing and is done', () => {
  const { pane, view } = viewWithBars(8, 8);
  pane.visible = { from: 0, to: 8 };
  view.goToMoment(barTime(5) + 60);
  pane.visible = { from: 20, to: 28 };
  view.barsChanged();
  expect(pane.centredSlots).toEqual([]);
});

test('a moment off screen is centred', () => {
  const { pane, view } = viewWithBars(8, 8);
  pane.visible = { from: 0, to: 4 };
  view.goToMoment(barTime(6) + 30);
  expect(pane.centredSlots).toEqual([6]);
});

test('a moment before the oldest bar waits for a page and is centred once it arrives', () => {
  const { pane, view } = viewWithBars(4, 8);
  view.goToMoment(barTime(0) - 1000);
  expect(pane.olderRequests).toBe(1);
  expect(pane.centredSlots).toEqual([]);

  answerOlderPage(pane, view, 2);
  expect(pane.olderRequests).toBe(2);
  expect(pane.centredSlots).toEqual([]);

  answerOlderPage(pane, view, 2);
  expect(pane.olderRequests).toBe(2);
  expect(pane.centredSlots).toEqual([0]);
});

test('a moment before the oldest bar settles on slot 0 when older bars ended', () => {
  const { pane, view } = viewWithBars(8, 8);
  pane.visible = { from: 4, to: 8 };
  pane.olderEnded = true;
  view.goToMoment(barTime(0) - 1000);
  expect(pane.olderRequests).toBe(0);
  expect(pane.centredSlots).toEqual([0]);
});

test('a range that fits is shown whole', () => {
  const { pane, view } = viewWithBars(12, 8);
  view.followRange(slotRange(2, 5));
  expect(pane.shownSpans).toEqual([{ first: 2, last: 5 }]);
  expect(pane.olderRequests).toBe(0);
});

test('a range wider than the pane keeps its end and asks for no page', () => {
  const { pane, view } = viewWithBars(20, 8);
  view.followRange(slotRange(1, 15));
  expect(pane.shownSpans).toEqual([{ first: 8, last: 15 }]);
  expect(pane.olderRequests).toBe(0);
});

test('a range reaching before the oldest bar asks for a page and shows nothing yet', () => {
  const { pane, view } = viewWithBars(4, 8);
  view.followRange({ fromSeconds: barTime(0) - 900, toSeconds: barTime(3) });
  expect(pane.olderRequests).toBe(1);
  expect(pane.shownSpans).toEqual([]);
});

test('the followed range is shown again after a bar is appended', () => {
  const { pane, view } = viewWithBars(12, 8);
  view.followRange(slotRange(2, 5));
  pane.appendBars(1);
  // A chart that follows the live edge moves its view when a bar arrives.
  pane.visible = { from: 3, to: 6 };
  view.barsChanged();
  expect(pane.shownSpans).toEqual([
    { first: 2, last: 5 },
    { first: 2, last: 5 },
  ]);
});

test('the followed range is dropped once the user takes the view', () => {
  const { pane, view } = viewWithBars(12, 8);
  view.followRange(slotRange(2, 5));
  view.viewTaken();
  pane.appendBars(1);
  pane.visible = { from: 3, to: 6 };
  view.barsChanged();
  expect(pane.shownSpans).toEqual([{ first: 2, last: 5 }]);
});

test('followRange(null) stops following', () => {
  const { pane, view } = viewWithBars(12, 8);
  view.followRange(slotRange(2, 5));
  view.followRange(null);
  pane.visible = { from: 4, to: 9 };
  view.barsChanged();
  expect(pane.shownSpans).toEqual([{ first: 2, last: 5 }]);
});

test('a moment set before any bar is applied when bars arrive', () => {
  const { pane, view } = viewWithBars(0, 8);
  view.goToMoment(barTime(7));
  expect(pane.centredSlots).toEqual([]);
  pane.appendBars(5);
  pane.visible = { from: 0, to: 5 };
  view.barsChanged();
  expect(pane.centredSlots).toEqual([7]);
});

test('onRangeShown tells an unchanged range once', () => {
  const { pane, view } = viewWithBars(8, 8);
  const told: ShownRange[] = [];
  view.onRangeShown = (range) => {
    told.push(range);
  };
  pane.visible = { from: 1.5, to: 4.25 };
  view.viewportChanged();
  view.viewportChanged();
  expect(told).toEqual([{ fromSeconds: barTime(2), toSeconds: barTime(4) }]);
});

test('slotClicked picks bar and future times and nothing before the first bar', () => {
  const { view } = viewWithBars(8, 8);
  const picked: number[] = [];
  view.onMomentPicked = (timeSeconds) => {
    picked.push(timeSeconds);
  };
  view.slotClicked(3);
  view.slotClicked(11);
  view.slotClicked(-1);
  expect(picked).toEqual([barTime(3), barTime(11)]);
});

test('shownRange names each bar its own time across a weekend gap', () => {
  const bars = barsAcrossWeekendGap();
  const { pane, view } = viewWithBarList(bars, 8);
  pane.visible = { from: 2, to: 5 };
  expect(view.shownRange()).toEqual({ fromSeconds: bars[2].time, toSeconds: bars[5].time });
});

test('slotClicked names a bar its own time after a weekend gap', () => {
  const bars = barsAcrossWeekendGap();
  const { view } = viewWithBarList(bars, 8);
  const picked: number[] = [];
  view.onMomentPicked = (timeSeconds) => {
    picked.push(timeSeconds);
  };
  view.slotClicked(5);
  expect(picked).toEqual([bars[5].time]);
});

test('a followed range after a weekend gap shows the slots of those bars', () => {
  const bars = barsAcrossWeekendGap();
  const { pane, view } = viewWithBarList(bars, 8);
  view.followRange({ fromSeconds: bars[4].time, toSeconds: bars[6].time });
  expect(pane.shownSpans).toEqual([{ first: 4, last: 6 }]);
});

test('a moment inside a weekend gap goes to the last bar before it', () => {
  const bars = barsAcrossWeekendGap();
  const { pane, view } = viewWithBarList(bars, 8);
  pane.visible = { from: 4, to: 6 };
  view.goToMoment(bars[3].time + WEEKEND_GAP_SECONDS / 2);
  expect(pane.centredSlots).toEqual([3]);
});

test('a moment on the last fully visible slot moves nothing', () => {
  const { pane, view } = viewWithBars(8, 8);
  pane.visible = { from: 0, to: 4 };
  view.goToMoment(barTime(4) + 60);
  expect(pane.centredSlots).toEqual([]);
});

test('a moment on the slot after the last fully visible one is centred', () => {
  const { pane, view } = viewWithBars(8, 8);
  pane.visible = { from: 0, to: 4 };
  view.goToMoment(barTime(5) + 60);
  expect(pane.centredSlots).toEqual([5]);
});

test('a repeated range with floating point drift does not show the slots again', () => {
  const { pane, view } = viewWithBars(12, 8);
  view.followRange(slotRange(2, 5));
  pane.visible = { from: 2 + 1e-9, to: 5 - 1e-9 };
  view.barsChanged();
  expect(pane.shownSpans).toEqual([{ first: 2, last: 5 }]);
});
