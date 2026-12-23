import type { ProfileCancelled, ProfileError, ProfileResult } from '../../../../shared/bridge/types';
import type { MarketDataPort, TickProfileRequest, Unsubscribe } from '../../../bridge/marketDataPort';
import { IN_FLIGHT_SAFETY_MS } from './profileRequestLimits';
import { sameProfileWindow, type ProfileWindow } from './profileWindow';

/** A request a drawing asked for while another one was in flight. */
interface WaitingTickProfile {
  readonly ownerId: string;
  readonly request: TickProfileRequest;
}

/** The request the backend is working on and the drawing that asked for it. */
interface InFlightTickProfile extends WaitingTickProfile {
  readonly sentAt: number;
}

/**
 * The backend computes one tick profile at a time and a new request replaces the load in flight, so
 * drawings share this queue: one request is in flight and the others wait their turn. A drawing that
 * re-requests while its own request is in flight is sent at once, which replaces that load exactly
 * as a single drawing did before.
 *
 * Every request sent names the live window of the drawing that asked, so the host's live results reach
 * that drawing alone. The queue remembers which drawings the host still holds a live window for, and
 * releases each of those windows exactly once, when the drawing lets it go.
 *
 * Every tool of one market data port asks through the same queue: two queues would cancel one another's
 * loads, so the port's queue is shared and lives while at least one tool holds it.
 */
export class TickProfileRequestQueue {
  private inFlight: InFlightTickProfile | null = null;
  private waiting: WaitingTickProfile[] = [];
  /** The drawings whose last sent request left a live window on the host, by the key that window answers to. */
  private readonly liveWindowOwners = new Set<string>();
  private readonly unsubscribe: Unsubscribe[];

  constructor(
    private readonly port: MarketDataPort,
    private readonly now: () => number = Date.now,
  ) {
    this.unsubscribe = [
      port.onTickProfile((profile: ProfileResult) => this.finish(profile)),
      port.onTickProfileCancelled((event: ProfileCancelled) => this.finish(event)),
      port.onTickProfileError((event: ProfileError) => this.finish(event)),
    ];
  }

  /**
   * The port of one drawing: a full port, so a requester talks to it as it always talked to the
   * bridge. Its requests go through the queue, its cancel names only its own request, its live
   * results are only the ones of the window it holds, and the rest pass straight to the real port.
   */
  portFor(ownerId: string): MarketDataPort {
    return {
      requestTickProfile: (request) => this.enqueue(ownerId, request),
      cancelTickProfile: () => this.cancel(ownerId),
      releaseLiveTickProfile: (liveKey) => this.port.releaseLiveTickProfile(liveKey),
      onTickProfile: (handler) => this.port.onTickProfile(handler),
      // A live result is not a terminal event: it never ends the load in flight, it only reaches the drawing
      // whose live window it names.
      onTickProfileLive: (handler) =>
        this.port.onTickProfileLive((profile) => {
          if (profile.liveKey === ownerId) {
            handler(profile);
          }
        }),
      onTickProfileCancelled: (handler) => this.port.onTickProfileCancelled(handler),
      onTickProfileError: (handler) => this.port.onTickProfileError(handler),
    };
  }

  /**
   * Drops a waiting request of that drawing and releases the live window it holds: the drawing gave both
   * up on its own, so the load in flight is left alone.
   */
  release(ownerId: string): void {
    this.dropWaiting(ownerId);
    this.releaseLiveWindow(ownerId);
  }

  /**
   * A drawing left the tool that asked for it: its waiting request and its live window go, and the load it
   * had in flight is forgotten rather than cancelled, so a tool that goes away cannot stop another tool's
   * load. The next waiting request takes the backend over.
   */
  abandon(ownerId: string): void {
    this.releaseLiveWindow(ownerId);
    this.dropWaiting(ownerId);
    if (this.forgetLoadOf(ownerId)) {
      this.sendNext();
    }
  }

  /**
   * Stops the load in flight — the one backend cancel a reset sends — and releases every live window the
   * drawings hold. The next waiting request is not sent, because the caller drops every drawing and calls
   * `clear` next.
   */
  cancelInFlight(): void {
    this.releaseLiveWindows();
    if (this.inFlight === null) {
      return;
    }
    this.inFlight = null;
    this.port.cancelTickProfile();
  }

  /** Forgets every request and every live window without touching the backend: the session's backend state is gone. */
  clear(): void {
    this.inFlight = null;
    this.waiting = [];
    this.liveWindowOwners.clear();
  }

  /** Releases the live windows the drawings still hold, then forgets everything and stops listening. */
  dispose(): void {
    this.releaseLiveWindows();
    this.clear();
    for (const release of this.unsubscribe) {
      release();
    }
  }

  private enqueue(ownerId: string, request: TickProfileRequest): void {
    this.forgetLostInFlight();
    if (this.inFlight !== null && this.inFlight.ownerId !== ownerId) {
      this.hold(ownerId, request);
      return;
    }
    this.send(ownerId, request);
  }

  private send(ownerId: string, request: TickProfileRequest): void {
    this.rememberLiveWindow(ownerId, request);
    this.inFlight = { ownerId, request, sentAt: this.now() };
    // The request names the window of the drawing that asked, so that drawing alone hears its live results.
    this.port.requestTickProfile({ ...request, liveKey: ownerId });
  }

  /**
   * Remembers whether the host now holds a live window for that drawing. This request replaces the window
   * its key names, so a request with no live end leaves nothing to release.
   */
  private rememberLiveWindow(ownerId: string, request: TickProfileRequest): void {
    if (request.liveUntilMs === undefined) {
      this.liveWindowOwners.delete(ownerId);
      return;
    }
    this.liveWindowOwners.add(ownerId);
  }

  /** Queues a request behind the load in flight; a newer request of that drawing replaces its waiting one. */
  private hold(ownerId: string, request: TickProfileRequest): void {
    const queued = this.waiting.findIndex((entry) => entry.ownerId === ownerId);
    if (queued < 0) {
      this.waiting.push({ ownerId, request });
      return;
    }
    this.waiting[queued] = { ownerId, request };
  }

  /** Drops that drawing's waiting request, if it has one. */
  private dropWaiting(ownerId: string): void {
    this.waiting = this.waiting.filter((entry) => entry.ownerId !== ownerId);
  }

  /** Releases the live window of that drawing, if the host still holds one for it. */
  private releaseLiveWindow(ownerId: string): void {
    if (!this.liveWindowOwners.delete(ownerId)) {
      return;
    }
    this.port.releaseLiveTickProfile(ownerId);
  }

  private releaseLiveWindows(): void {
    for (const ownerId of [...this.liveWindowOwners]) {
      this.releaseLiveWindow(ownerId);
    }
  }

  /**
   * A drawing withdrew its request: a waiting one is only dropped. The load in flight gets a separate
   * backend cancel only when nothing else waits, because a waiting request already replaces the load
   * in flight, and a cancel could reach the backend after that request and stop the wrong load. The
   * drawing's live window goes either way, since it wants no more live results.
   */
  private cancel(ownerId: string): void {
    this.releaseLiveWindow(ownerId);
    if (!this.forgetLoadOf(ownerId)) {
      this.dropWaiting(ownerId);
      return;
    }
    if (this.waiting.length === 0) {
      this.port.cancelTickProfile();
      return;
    }
    this.sendNext();
  }

  /** Frees the backend from that drawing's load in flight, which the caller then cancels or replaces. */
  private forgetLoadOf(ownerId: string): boolean {
    if (this.inFlight?.ownerId !== ownerId) {
      return false;
    }
    this.inFlight = null;
    return true;
  }

  /** A terminal event for the load in flight frees the backend for the next waiting request. */
  private finish(outcome: ProfileWindow): void {
    if (this.inFlight === null || !sameProfileWindow(outcome, this.inFlight.request)) {
      return;
    }
    this.inFlight = null;
    this.sendNext();
  }

  private sendNext(): void {
    const [next] = this.waiting;
    if (this.inFlight !== null || next === undefined) {
      return;
    }
    this.waiting = this.waiting.slice(1);
    this.send(next.ownerId, next.request);
  }

  /** The queue's use of the safety cutoff: no timer reads it, it is checked when the next request arrives. */
  private forgetLostInFlight(): void {
    if (this.inFlight !== null && this.now() - this.inFlight.sentAt > IN_FLIGHT_SAFETY_MS) {
      this.inFlight = null;
    }
  }
}
