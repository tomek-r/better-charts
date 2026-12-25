import { createContext, useState, type ReactNode } from 'react';
import { useRequiredContext } from '../../shared/context/useRequiredContext';
import { createSharedBridgeStores, type SharedBridgeStores } from './bridgeSessionStores';
import { createBridgeStartup, type BridgeStartup } from './bridgeStartup';

/** The bridge every chart shares: the stores the shared handlers write and the startup handshake they wait for. */
export interface SharedBridge {
  stores: SharedBridgeStores;
  startup: BridgeStartup;
}

const SharedBridgeContext = createContext<SharedBridge | null>(null);

/** Holds the one shared bridge part for its lifetime; every chart below it builds its session on these stores. */
export function SharedBridgeProvider({ children }: { children: ReactNode }) {
  const [shared] = useState<SharedBridge>(() => ({
    stores: createSharedBridgeStores(),
    startup: createBridgeStartup(),
  }));
  return <SharedBridgeContext value={shared}>{children}</SharedBridgeContext>;
}

export function useSharedBridge(): SharedBridge {
  return useRequiredContext(SharedBridgeContext, 'useSharedBridge must be used inside SharedBridgeProvider.');
}
