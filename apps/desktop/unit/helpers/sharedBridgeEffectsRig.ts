import { renderHook } from '@testing-library/react';
import { expect } from 'vitest';
import { createSharedBridgeStores, type SharedBridgeStores } from '../../src/features/bridge/bridgeSessionStores';
import { createBridgeStartup, type BridgeStartup } from '../../src/features/bridge/bridgeStartup';
import type { BridgeTicketResponsePort } from '../../src/features/bridge/bridgeTicketResponseHandlers';
import { useSharedBridgeEffects } from '../../src/features/bridge/useSharedBridgeEffects';
import {
  createOrderTicketStores,
  type OrderTicketStores,
} from '../../src/features/order-ticket/draft/orderTicketStores';
import type { RiskPreview } from '../../src/shared/bridge/types';

/** The account and symbol a mounted shared effect binds its session to, and the stores it writes. */
export interface SharedEffectMount {
  readonly accountLogin: string;
  readonly brokerServer: string;
  readonly currentSymbol: string;
  /** The shared stores the effect writes; a fresh set when the case does not hold one. */
  readonly stores?: SharedBridgeStores;
}

interface SharedEffectProps {
  stores: SharedBridgeStores;
  startup: BridgeStartup;
  accountLoginRef: { current: string | undefined };
  brokerServerRef: { current: string | undefined };
  ticket: BridgeTicketResponsePort;
  currentSymbol: { current: string | undefined };
}

export interface SharedEffectRig {
  readonly stores: SharedBridgeStores;
  /** The startup handshake the charts wait for. */
  readonly startup: BridgeStartup;
  /** The ticket the mounted effect answers, with its own coordination refs. */
  readonly ticket: OrderTicketStores;
  /** The account refs the mounted effect binds its session to. */
  readonly accountLoginRef: { current: string | undefined };
  readonly brokerServerRef: { current: string | undefined };
  /** Re-renders the hook over another shared store, as a new chart session does. */
  rerenderWith(stores: SharedBridgeStores): void;
  /** Re-renders the hook over a new set of shared stores, which this returns. */
  rerenderWithFreshStores(): SharedBridgeStores;
  unmount(): void;
}

/** The ticket port the response handlers write through: the ticket's own coordination refs and setters. */
function ticketPortOf(ticketStores: OrderTicketStores): BridgeTicketResponsePort {
  return {
    riskVersion: ticketStores.coordination.riskVersion,
    riskBrokerVersion: ticketStores.coordination.riskBrokerVersion,
    riskPreviewDisplayRef: ticketStores.coordination.riskPreviewDisplayRef,
    orderCheckGeneration: ticketStores.coordination.orderCheckGeneration,
    orderCheckPending: ticketStores.coordination.orderCheckPending,
    ...ticketStores.setters.broker,
  };
}

/** Mounts the shared bridge effect over real stores, with the account refs the session binds it to. */
export function mountSharedBridgeEffects(mount: SharedEffectMount): SharedEffectRig {
  const ticketStores = createOrderTicketStores();
  let props: SharedEffectProps = {
    stores: mount.stores ?? createSharedBridgeStores(),
    startup: createBridgeStartup(),
    accountLoginRef: { current: mount.accountLogin },
    brokerServerRef: { current: mount.brokerServer },
    ticket: ticketPortOf(ticketStores),
    currentSymbol: { current: mount.currentSymbol },
  };
  const hook = renderHook((deps: SharedEffectProps) => useSharedBridgeEffects(deps), { initialProps: props });
  const { stores, startup, accountLoginRef, brokerServerRef } = props;
  const rig: SharedEffectRig = {
    stores,
    startup,
    ticket: ticketStores,
    accountLoginRef,
    brokerServerRef,
    rerenderWith(next) {
      props = { ...props, stores: next };
      hook.rerender(props);
    },
    rerenderWithFreshStores() {
      const next = createSharedBridgeStores();
      rig.rerenderWith(next);
      return next;
    },
    unmount() {
      hook.unmount();
    },
  };
  return rig;
}

export function trackStartupSettlement(startup: BridgeStartup): { settledAs: boolean | undefined } {
  const settlement: { settledAs: boolean | undefined } = { settledAs: undefined };
  void startup.settled.then((available) => {
    settlement.settledAs = available;
  });
  return settlement;
}

/** The ticket after the bridge answered its risk preview for the draft on screen: the preview is held, not loading, no error. */
export function expectRiskPreviewAnswered(ticket: OrderTicketStores, preview: RiskPreview, draftVersion: number): void {
  expect(ticket.broker.getState().riskPreview).toStrictEqual(preview);
  expect(ticket.broker.getState().riskLoading).toBe(false);
  expect(ticket.broker.getState().riskError).toBeUndefined();
  expect(ticket.coordination.riskBrokerVersion.current).toBe(draftVersion);
  expect(ticket.coordination.riskPreviewDisplayRef.current).toStrictEqual(preview);
}
