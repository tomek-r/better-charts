import type { LiveProfileResult, ProfileCancelled, ProfileError, ProfileResult } from '../../shared/bridge/types';
import { errorText } from '../../shared/errorText';
import type { ChartBridge } from './chartBridge';

/**
 * How the profile's price range is cut into rows: a row count (1-128), or a fixed row height of `ticks` symbol
 * ticks (1-100000) whose row count follows the range. The backend coarsens a range that would need over 1000 rows.
 */
export type ProfileRowsLayout = { kind: 'rows'; count: number } | { kind: 'ticksPerRow'; ticks: number };

/** What the user chose for the histogram; both are validated by the backend. */
export interface ProfileRequestParams {
  rowsLayout: ProfileRowsLayout;
  /** Share of the total weight the value area covers, an integer 1-100. */
  valueAreaPercent: number;
}

/** A bounded tick-profile request: the window `[fromMs, endMs)` of one symbol. */
export interface TickProfileRequest extends ProfileRequestParams {
  symbol: string;
  fromMs: number;
  endMs: number;
  /**
   * The range's own end when the request was clipped to the live edge: the host then keeps that window live up to
   * it, folding every newer quote and publishing `tick-profile-live`. Absent for a range that is already closed.
   */
  liveUntilMs?: number;
  /**
   * The live window this request speaks for: the host replaces that window with this request's, and drops it when
   * `liveUntilMs` is absent, leaving every other window alone. Absent for a request that names no window.
   */
  liveKey?: string;
}

export type Unsubscribe = () => void;

/**
 * The only door a chart tool has to the bridge: an allow-list of read-only market
 * data requests and result events. It is deliberately narrow and has no generic
 * `invoke`. Chart tools must never reach execution commands (orders, dispatch,
 * modification, close), which is why a tool receives this port and never the Tauri
 * `invoke`/`listen` functions. Extend it with another read-only data kind only.
 */
export interface MarketDataPort {
  requestTickProfile(request: TickProfileRequest): void;
  /** Stops the load in flight only: the live windows the host holds stay as they are. */
  cancelTickProfile(): void;
  /** Drops the live window `liveKey` names; a window the host no longer holds is already released. */
  releaseLiveTickProfile(liveKey: string): void;
  onTickProfile(handler: (profile: ProfileResult) => void): Unsubscribe;
  onTickProfileLive(handler: (profile: LiveProfileResult) => void): Unsubscribe;
  onTickProfileCancelled(handler: (event: ProfileCancelled) => void): Unsubscribe;
  onTickProfileError(handler: (event: ProfileError) => void): Unsubscribe;
}

/** The bridge-side publisher: the market runtime forwards events it accepted into the port. */
export interface MarketDataPublisher {
  publishTickProfile(profile: ProfileResult): void;
  publishTickProfileLive(profile: LiveProfileResult): void;
  publishTickProfileCancelled(event: ProfileCancelled): void;
  publishTickProfileError(event: ProfileError): void;
}

export interface MarketDataConnection {
  port: MarketDataPort;
  publisher: MarketDataPublisher;
}

function createEventChannel<T>() {
  const handlers = new Set<(value: T) => void>();
  return {
    subscribe(handler: (value: T) => void): Unsubscribe {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    publish(value: T): void {
      for (const handler of [...handlers]) {
        handler(value);
      }
    },
  };
}

/** One long-lived instance per bridge session; it outlives the market runtime's effect runs. */
export function createMarketDataConnection(bridge: ChartBridge): MarketDataConnection {
  const profile = createEventChannel<ProfileResult>();
  const live = createEventChannel<LiveProfileResult>();
  const cancelled = createEventChannel<ProfileCancelled>();
  const failed = createEventChannel<ProfileError>();
  return {
    port: {
      requestTickProfile: ({ symbol, fromMs, endMs, liveUntilMs, liveKey, rowsLayout, valueAreaPercent }) => {
        // A rejected command never produces a backend event, so the requester would wait
        // forever: report it as the same error event a backend failure would send.
        bridge
          .invoke('request_tick_profile', {
            symbol,
            fromMs,
            endMs,
            // The command takes null for "no live window", which is the one-off profile.
            liveUntilMs: liveUntilMs ?? null,
            liveKey: liveKey ?? null,
            rowsLayout,
            valueAreaPercent,
          })
          .catch((reason: unknown) => {
            failed.publish({
              symbol,
              fromMs,
              endMs,
              message: `Volume profile request failed: ${errorText(reason)}`,
            });
          });
      },
      // Silent on failure by design: a cancel names no request, so there is no
      // `ProfileError` to attribute; the tool has already abandoned the request locally.
      cancelTickProfile: () => {
        void bridge.invoke('cancel_tick_profile').catch(() => undefined);
      },
      // Silent on failure for the same reason: the tool has already let the window go.
      releaseLiveTickProfile: (liveKey) => {
        void bridge.invoke('release_live_tick_profile', { liveKey }).catch(() => undefined);
      },
      onTickProfile: profile.subscribe,
      onTickProfileLive: live.subscribe,
      onTickProfileCancelled: cancelled.subscribe,
      onTickProfileError: failed.subscribe,
    },
    publisher: {
      publishTickProfile: profile.publish,
      publishTickProfileLive: live.publish,
      publishTickProfileCancelled: cancelled.publish,
      publishTickProfileError: failed.publish,
    },
  };
}
