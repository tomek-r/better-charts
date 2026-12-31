import { timeframeBarOffset, timeframeBarTime } from '../../../../shared/bridge/timeframes';
import type { TimeModel } from '../bars/timeModel';

/** Floating point error from a range computed out of pixel width and slot spacing, in slots. */
const SLOT_TOLERANCE = 0.01;

/** The times of the first and last whole slots on screen, in UTC seconds. */
export interface ShownRange {
  readonly fromSeconds: number;
  readonly toSeconds: number;
}

/** The chart view of one window, as read and driven by a SyncedView. */
export interface SyncedViewPane {
  readonly bars: TimeModel;
  /** Fractional logical range on screen, or null while the pane has none to report. */
  visibleRange(): { from: number; to: number } | null;
  /** How many slots the pane can show at its smallest zoom. */
  mostSlots(): number;
  /** Shows these whole slots across the pane, prices refitted. */
  showSlots(first: number, last: number): void;
  /** Puts a slot in the middle at the same zoom, prices refitted. */
  centreSlot(slot: number): void;
  /** False for tick-built bars and for Renko-like styles, whose slots are no equal time steps. */
  hasEvenTimeAxis(): boolean;
  /** Asks for one older page; safe to call while one is on its way. */
  requestOlder(): void;
  olderBarsEnded(): boolean;
}

interface SlotSpan {
  readonly first: number;
  readonly last: number;
}

/** Where a time sits among the bars held here. */
interface TimePlacement {
  /** The bars held, oldest first. */
  readonly bars: TimeModel['bars'];
  /** Index of the newest bar held. */
  readonly newest: number;
  /** Index of the newest bar at or before the time, or -1 when the time precedes every bar. */
  readonly held: number;
}

type FollowTarget =
  | { readonly kind: 'moment'; readonly timeSeconds: number }
  | { readonly kind: 'range'; readonly range: ShownRange }
  | { readonly kind: 'oneShotRange'; readonly range: ShownRange };

/** One chart's view of another chart's view: it reports the slots on screen and drives its pane. */
export class SyncedView {
  onRangeShown?: (range: ShownRange) => void;
  onMomentPicked?: (timeSeconds: number) => void;

  private target: FollowTarget | null = null;
  /** Slots the last range application showed, so an unchanged repeat shows nothing. */
  private appliedSpan: SlotSpan | null = null;
  private toldRange: ShownRange | null = null;

  constructor(private readonly pane: SyncedViewPane) {}

  /** The whole slots fully on screen, or null when the pane shows none of them. */
  shownRange(): ShownRange | null {
    const bars = this.pane.bars.bars;
    if (bars.length === 0 || !this.pane.hasEvenTimeAxis()) {
      return null;
    }
    const visible = this.pane.visibleRange();
    if (visible === null) {
      return null;
    }
    const first = Math.max(0, Math.ceil(visible.from));
    const last = Math.floor(visible.to);
    if (last < first) {
      return null;
    }
    return { fromSeconds: this.slotTime(first), toSeconds: this.slotTime(last) };
  }

  /** Follows one moment until the pane can show it, then stops following. */
  goToMoment(timeSeconds: number): void {
    this.target = { kind: 'moment', timeSeconds };
    this.applyTarget();
  }

  /** Follows a range of slots until it is replaced or taken; null stops following. */
  followRange(range: ShownRange | null): void {
    this.target = range === null ? null : { kind: 'range', range };
    this.applyTarget();
  }

  /**
   * Frames a range of slots once, as a user's own request: the pane pages older bars until it can show the
   * range whole, and then stops following, so a later bar never snaps the pane back onto it.
   */
  showRange(range: ShownRange): void {
    this.target = { kind: 'oneShotRange', range };
    this.applyTarget();
  }

  /** The user pressed or wheeled this chart, so following stops until another chart asks again. */
  viewTaken(): void {
    this.target = null;
  }

  /** Bars were replaced, prepended or appended, a page was answered, or the pane was resized. */
  barsChanged(): void {
    this.applyTarget();
  }

  /** The pane's view moved: report the whole slots on screen whenever they are new. */
  viewportChanged(): void {
    const shown = this.shownRange();
    if (shown === null) {
      return;
    }
    const told = this.toldRange;
    // The follower already lines up with this range, so repeating it would only make it work again.
    if (told !== null && told.fromSeconds === shown.fromSeconds && told.toSeconds === shown.toSeconds) {
      return;
    }
    this.toldRange = shown;
    this.onRangeShown?.(shown);
  }

  /** A slot was clicked: the other chart follows the time that slot opens at. */
  slotClicked(slot: number): void {
    if (slot < 0 || this.pane.bars.bars.length === 0) {
      return;
    }
    this.onMomentPicked?.(this.slotTime(slot));
  }

  private applyTarget(): void {
    const target = this.target;
    // Without bars there are no slots to name, so the target waits for the first page.
    if (target === null || this.pane.bars.bars.length === 0) {
      return;
    }
    if (target.kind === 'moment') {
      this.applyMoment(target.timeSeconds);
      return;
    }
    this.applyRange(target.range, target.kind === 'oneShotRange');
  }

  private applyMoment(timeSeconds: number): void {
    const firstBarTime = this.pane.bars.bars[0].time;
    // The moment lies before the oldest bar held here, so it needs one older page first.
    if (timeSeconds < firstBarTime && !this.pane.olderBarsEnded()) {
      this.pane.requestOlder();
      return;
    }
    // A moment is done once it lands; cleared before touching the pane so a re-entrant report cannot repeat it.
    this.target = null;
    const slot = this.slotOf(timeSeconds);
    const visible = this.pane.visibleRange();
    const slotShown = visible !== null && visible.from <= slot && slot <= visible.to;
    if (!slotShown) {
      this.pane.centreSlot(slot);
    }
  }

  private applyRange(range: ShownRange, oneShot: boolean): void {
    // Tick-built and Renko-like bars have no equal time steps for another chart to line up with. A range
    // the user asked for is still framed on them, by the bars the range names rather than by the time grid.
    if (!oneShot && !this.pane.hasEvenTimeAxis()) {
      return;
    }
    const firstBarTime = this.pane.bars.bars[0].time;
    const last = this.lastRangeSlot(range.toSeconds);
    // The range ends before the oldest bar, or starts there with fewer bars than the pane can show:
    // either way bars are missing and one more page has to arrive before the range can be shown whole.
    const reachesOlder =
      range.toSeconds < firstBarTime || (range.fromSeconds < firstBarTime && last + 1 < this.pane.mostSlots());
    if (reachesOlder && !this.pane.olderBarsEnded()) {
      this.pane.requestOlder();
      return;
    }
    if (oneShot) {
      this.oneShotShown();
    }
    // With no older bars left to load, the range begins at the oldest bar that exists.
    const first = reachesOlder ? 0 : this.clampedFirstSlot(range.fromSeconds, last);
    this.showWholeSlots({ first, last });
  }

  /** The last slot a requested range shows: its end bar, or the grid slot that end falls in. */
  private lastRangeSlot(toSeconds: number): number {
    if (this.pane.hasEvenTimeAxis()) {
      return this.slotOf(toSeconds);
    }
    return Math.max(0, lastBarAtOrBefore(this.pane.bars.bars, toSeconds));
  }

  /** The first slot a range can start at: not past its last slot, and no more slots than the pane fits. */
  private clampedFirstSlot(fromSeconds: number, last: number): number {
    const firstAtOrAfter = this.firstRangeSlot(fromSeconds);
    return Math.max(Math.min(firstAtOrAfter, last), last - this.pane.mostSlots() + 1);
  }

  /** The first slot at or after a time, by the time grid where the pane has one and by its bars where not. */
  private firstRangeSlot(fromSeconds: number): number {
    if (this.pane.hasEvenTimeAxis()) {
      return this.firstSlotAtOrAfter(fromSeconds);
    }
    const bars = this.pane.bars.bars;
    const held = lastBarAtOrBefore(bars, fromSeconds);
    if (bars[held]?.time === fromSeconds) {
      return held;
    }
    return Math.min(bars.length - 1, Math.max(0, held + 1));
  }

  /**
   * A range the user asked for is shown once: the target is cleared before the pane moves, so a bar arriving
   * later cannot snap the pane back, and the applied span goes with it, so asking for it again frames it again.
   */
  private oneShotShown(): void {
    this.target = null;
    this.appliedSpan = null;
  }

  private showWholeSlots(span: SlotSpan): void {
    if (this.spanAlreadyShown(span)) {
      return;
    }
    this.appliedSpan = span;
    this.pane.showSlots(span.first, span.last);
  }

  /** A repeat of the last shown slots, with the view still on them, moves nothing. */
  private spanAlreadyShown(span: SlotSpan): boolean {
    const applied = this.appliedSpan;
    if (applied === null || applied.first !== span.first || applied.last !== span.last) {
      return false;
    }
    const visible = this.pane.visibleRange();
    if (visible === null) {
      return false;
    }
    return Math.abs(visible.from - span.first) <= SLOT_TOLERANCE && Math.abs(visible.to - span.last) <= SLOT_TOLERANCE;
  }

  /** Future slots hold no bar, so their time comes from the even time grid. */
  private slotTime(slot: number): number {
    const bars = this.pane.bars.bars;
    const newest = bars.length - 1;
    if (slot <= newest) {
      return bars[slot].time;
    }
    return timeframeBarTime(this.pane.bars.timeframe, bars[newest].time, slot - newest);
  }

  /** Locates a time among the bars held here, by the newest bar at or before it. */
  private locateTime(timeSeconds: number): TimePlacement {
    const bars = this.pane.bars.bars;
    return { bars, newest: bars.length - 1, held: lastBarAtOrBefore(bars, timeSeconds) };
  }

  private slotOf(timeSeconds: number): number {
    const { newest, held } = this.locateTime(timeSeconds);
    // A time before every bar can only be named as the chart's first slot.
    if (held < 0) {
      return 0;
    }
    if (held < newest) {
      return held;
    }
    // Past the newest bar only the even time grid can name the slot.
    return newest + Math.floor(this.pastNewestOffset(timeSeconds));
  }

  /** The first slot at or after a time, naming an empty future slot when no bar lies there yet. */
  private firstSlotAtOrAfter(timeSeconds: number): number {
    const { bars, newest, held } = this.locateTime(timeSeconds);
    if (held >= 0 && bars[held].time === timeSeconds) {
      return held;
    }
    if (held + 1 <= newest) {
      return held + 1;
    }
    return newest + Math.ceil(this.pastNewestOffset(timeSeconds));
  }

  private pastNewestOffset(timeSeconds: number): number {
    const bars = this.pane.bars.bars;
    return timeframeBarOffset(this.pane.bars.timeframe, bars[bars.length - 1].time, timeSeconds);
  }
}

/** Index of the newest bar at or before a time, or -1 when the time is before every bar. */
function lastBarAtOrBefore(bars: TimeModel['bars'], timeSeconds: number): number {
  let lower = 0;
  let upper = bars.length - 1;
  let found = -1;
  while (lower <= upper) {
    const middle = Math.floor((lower + upper) / 2);
    if (bars[middle].time <= timeSeconds) {
      found = middle;
      lower = middle + 1;
    } else {
      upper = middle - 1;
    }
  }
  return found;
}
