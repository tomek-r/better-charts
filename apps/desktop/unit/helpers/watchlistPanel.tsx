import { act, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { BridgeSessionScope } from '../../src/features/bridge/BridgeSessionProvider';
import type { BridgeSession } from '../../src/features/bridge/bridgeSession';
import { createSharedBridgeStores } from '../../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup } from '../../src/features/bridge/bridgeStartup';
import { OpenChartsScope } from '../../src/features/open-charts/OpenChartsProvider';
import { activeChartOf, createOpenChartsStore } from '../../src/features/open-charts/openChartsStore';
import { SymbolSearchProvider } from '../../src/features/symbol-search/SymbolSearchProvider';
import { ErrorNotificationsProvider } from '../../src/shared/ui/notification/ErrorNotifications';

/**
 * One window of a watchlist case: the bridge session its account lives in, and the providers the panel
 * reads. Each window has stores of its own, so no case sees another's account, connection or chart.
 */
export interface WatchlistWindow {
  readonly session: BridgeSession;
  /** Reports the session connected, which the panel's add button requires before it opens the search. */
  connect(): void;
  /** Renders `content` — the panel, or a probe beside it — inside the contexts the panel reads. */
  mount(content: ReactNode): void;
}

/** A window of its own, over fresh bridge stores and the one chart it shows. */
export function createWatchlistWindow(): WatchlistWindow {
  const shared = { stores: createSharedBridgeStores(), startup: createBridgeStartup() };
  const openCharts = createOpenChartsStore(shared);
  const { session } = activeChartOf(openCharts.getState());
  return {
    session,
    connect: () => {
      session.stores.connection.setters.setStatus({ state: 'connected' });
    },
    mount: (content) => {
      render(
        <OpenChartsScope store={openCharts}>
          <BridgeSessionScope session={session}>
            <SymbolSearchProvider>
              <ErrorNotificationsProvider>{content}</ErrorNotificationsProvider>
            </SymbolSearchProvider>
          </BridgeSessionScope>
        </OpenChartsScope>,
      );
    },
  };
}

/** Lets every command, answer and render a case queued travel to the screen. */
export async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
