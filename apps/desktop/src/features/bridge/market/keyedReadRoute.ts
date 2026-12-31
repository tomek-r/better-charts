import type { KeyedReadSource } from '../../chart/engine/indicators/keyedReadSource';
import { SubscriptionScope } from '../../../shared/bridge/subscriptionScope';
import type { ChartBridge } from '../chartBridge';

/** One read-only bridge route: the events it answers on, and the command that asks for a read. */
export interface KeyedReadRoute<Query, Page, Answer> {
  /** The Tauri command that queues one read. */
  readonly command: string;
  /** The event whose payload answers one key. */
  readonly pageEvent: string;
  /** The event whose payload says the route could not read one key. */
  readonly refusalEvent: string;
  /**
   * The symbol this query names itself, when its reads may ask for another symbol than the chart's; a query
   * naming none is read for the chart's own.
   */
  readonly namedSymbol?: (query: Query) => string | undefined;
  /** The read as the command's arguments; Tauri maps their camelCase names onto its snake_case parameters. */
  readonly wireArgs: (query: Query, symbol: string) => Record<string, unknown>;
  /** The host's page as the read that asked for it hears it. */
  readonly answerOf: (page: Page) => Answer;
  /** What a refused read hears: the values it holds stay, and nothing asks again on its own. */
  readonly refusal: Answer;
}

type RouteListener<Answer> = (answer: Answer) => void;

/** The route's one registration of its two events: the unlisten calls a departing read releases, and its start. */
interface EventRegistration {
  readonly scope: SubscriptionScope;
  readonly ready: Promise<void>;
}

/**
 * A keyed route as an indicator gets it: each read hears only the answers of the key it asked under, so several
 * reads can be in flight at once, and a read asking for the chart's symbol before the chart resolved it is
 * simply unread.
 */
export function createKeyedReadSource<Query extends { key: string }, Page extends { key: string }, Answer>(
  route: KeyedReadRoute<Query, Page, Answer>,
  chartSymbol: () => string | undefined,
  bridge: ChartBridge,
): KeyedReadSource<Query, Answer> {
  /** The listeners of every read in flight, by the key the host routes its answer by. */
  const listenersByKey = new Map<string, Set<RouteListener<Answer>>>();
  /**
   * The one registration of the route's two events, shared by every read while one listens: the events are
   * global, so a registration left behind keeps a closed chart alive in memory.
   */
  let registration: EventRegistration | null = null;

  /** Hands `answer` to every read listening for `key`; a read that already left hears nothing. */
  function deliver(key: string, answer: Answer): void {
    for (const listener of [...(listenersByKey.get(key) ?? [])]) {
      listener(answer);
    }
  }

  /** Registers one event and hands its unlisten to `scope`; a failed listen still settles without rejecting. */
  async function addEvent<Payload>(
    scope: SubscriptionScope,
    eventName: string,
    onPayload: (payload: Payload) => void,
  ): Promise<void> {
    try {
      const unlisten = await bridge.listen<Payload>(eventName, (payload) => {
        // A registration released before its listen resolved has not unlistened yet, so it must not deliver: the
        // event would reach the listener of a read that subscribed again beside it, twice.
        if (registration?.scope !== scope) {
          return;
        }
        onPayload(payload);
      });
      scope.add(unlisten);
    } catch {
      // A failed event still settles the wait, so a request still runs and its refusal answers the read.
    }
  }

  /** Registers both events for a new registration, each event keeping its cleanup on its own failure. */
  function startRegistration(): EventRegistration {
    const scope = new SubscriptionScope();
    const ready = Promise.all([
      addEvent<Page>(scope, route.pageEvent, (page) => deliver(page.key, route.answerOf(page))),
      addEvent<{ key: string }>(scope, route.refusalEvent, (refusal) => deliver(refusal.key, route.refusal)),
    ]).then(() => undefined);
    const started: EventRegistration = { scope, ready };
    registration = started;
    return started;
  }

  /** A request waits for the registration in place, if a read still listens, before its command is written. */
  function readyRegistration(): Promise<void> {
    return registration?.ready ?? Promise.resolve();
  }

  /** Drops one listener, disposing the shared registration once no read listens on any key. */
  function releaseRead(
    key: string,
    listener: RouteListener<Answer>,
    held: Set<RouteListener<Answer>>,
    shared: EventRegistration,
  ): void {
    held.delete(listener);
    if (held.size > 0) {
      return;
    }
    listenersByKey.delete(key);
    if (listenersByKey.size > 0) {
      return;
    }
    shared.scope.dispose();
    registration = null;
  }

  return {
    request: (query) => {
      // A read that names its own symbol asks for it even before the chart has resolved its own.
      const symbol = route.namedSymbol?.(query) ?? chartSymbol();
      if (symbol === undefined) {
        deliver(query.key, route.refusal);
        return;
      }
      void readyRegistration()
        .then(() => bridge.invoke(route.command, route.wireArgs(query, symbol)))
        .catch(() => deliver(query.key, route.refusal));
    },
    subscribe: (key, listener) => {
      const held = listenersByKey.get(key) ?? new Set<RouteListener<Answer>>();
      held.add(listener);
      listenersByKey.set(key, held);
      const shared = registration ?? startRegistration();
      let stopped = false;
      return () => {
        if (stopped) {
          return;
        }
        stopped = true;
        releaseRead(key, listener, held, shared);
      };
    },
  };
}
