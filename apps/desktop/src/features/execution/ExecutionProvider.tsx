import { createContext, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { OpenPosition } from '../../shared/bridge/types';
import { createFieldStore, type FieldStore } from '../../shared/store/fieldStore';
import { useRequiredContext } from '../../shared/context/useRequiredContext';
import { useStableActions } from '../../shared/identity/useStableActions';
import {
  useExecutionCommands,
  type ExecutionCommandActions,
  type ExecutionCommandState,
  type ExecutionStoreState,
} from './useExecutionCommands';
import { useErrorNotification } from '../../shared/ui/notification/ErrorNotifications';
import { useBridgeSessionStores } from '../bridge/BridgeSessionProvider';
import type { BridgeSessionStores } from '../bridge/bridgeSessionStores';
import { useChartResources } from '../chart/ChartWorkspaceProvider';
import { getOneClickTrading } from './oneClickTrading';
import { PositionActionConfirmDialog, type PendingPositionAction } from './PositionActionConfirmDialog';
import { useReversePosition } from './useReversePosition';

/** Asks before a close leaves while one-click trading is off; sends it at once while it is on. */
export type ConfirmPositionClose = (positionId: string, volume?: string | null) => void;

/** Asks before a reverse leaves while one-click trading is off; sends it at once while it is on. */
export type ConfirmPositionReverse = (positionId: string) => void;

/** Every action the provider hands out: the commands themselves plus the confirmed close and reverse. */
export type ExecutionProviderActions = ExecutionCommandActions & {
  confirmPositionClose: ConfirmPositionClose;
  confirmPositionReverse: ConfirmPositionReverse;
};

type PortfolioActions = Pick<ExecutionCommandState, 'closingTarget' | 'closeCancelStatus' | 'requestClosePosition'> &
  Pick<ExecutionProviderActions, 'confirmPositionClose' | 'confirmPositionReverse'>;

interface ExecutionContextValue {
  store: FieldStore<ExecutionStoreState>;
  actions: ExecutionProviderActions;
}

const ExecutionContext = createContext<ExecutionContextValue | null>(null);

/** Lazy read of the command state: callers snapshot it per command and never re-render on it. */
export function useExecutionStoreReader(): () => ExecutionStoreState {
  const { store } = useExecutionContext('Execution state must be read inside ExecutionProvider.');

  return () => store.getState();
}

export function ExecutionProvider({ children }: { children: ReactNode }) {
  const bridgeStores = useBridgeSessionStores();
  const { portfolio: portfolioStore } = bridgeStores;
  const { chart, positionOverlayState, setPendingModification } = useChartResources();
  const [store] = useState(() =>
    createFieldStore<ExecutionStoreState>({
      executionQueue: undefined,
      closingTarget: undefined,
      closeCancelStatus: undefined,
    }),
  );
  const [pendingAction, setPendingAction] = useState<PendingPositionAction>();
  const execution = useExecutionCommands({
    accountStore: bridgeStores.account,
    setPendingModification,
    positionOverlayState,
    chart,
    store,
  });
  const reversePosition = useReversePosition({ bridgeStores, store });
  // One-click trading skips the question, and so does a close the portfolio no longer lists: the
  // backend stays the authority on what can still be closed.
  const confirmPositionClose: ConfirmPositionClose = (positionId, volume = null) => {
    if (getOneClickTrading()) {
      void execution.requestClosePosition('portfolio', positionId, undefined, volume);
      return;
    }
    const position = findPortfolioPosition(portfolioStore, positionId);
    if (!position) {
      void execution.requestClosePosition('portfolio', positionId, undefined, volume);
      return;
    }
    setPendingAction({ kind: 'close', position, volume });
  };
  // A reverse needs the portfolio's own record of the position: the chart chip and the row carry
  // only its id, and the portfolio the trader confirmed is the one the dialog summarizes.
  const confirmPositionReverse: ConfirmPositionReverse = (positionId) => {
    const position = findPortfolioPosition(portfolioStore, positionId);
    if (!position) {
      return;
    }
    if (getOneClickTrading()) {
      void reversePosition(position);
      return;
    }
    setPendingAction({ kind: 'reverse', position });
  };
  const actions = useStableActions({
    setExecutionQueue: execution.setExecutionQueue,
    runCloseCancel: execution.runCloseCancel,
    requestClosePosition: execution.requestClosePosition,
    confirmPositionClose,
    confirmPositionReverse,
    requestCancelOrder: execution.requestCancelOrder,
    requestModifyDraft: execution.requestModifyDraft,
  });
  // Both members keep their identity for the provider's whole life, so the value is built once and never
  // rebuilt: every consumer of the context sees the same object on every render.
  const [contextValue] = useState<ExecutionContextValue>(() => ({ store, actions }));
  // The confirmation sends the action it asked about and lets the dialog go.
  const confirmPendingAction = (action: PendingPositionAction) => {
    setPendingAction(undefined);
    if (action.kind === 'close') {
      const { position, volume } = action;
      void execution.requestClosePosition('portfolio', position.positionId || position.ticket, undefined, volume);
      return;
    }
    void reversePosition(action.position);
  };

  return (
    <ExecutionContext value={contextValue}>
      <ExecutionErrorNotice store={store} />
      {children}
      {pendingAction ? (
        <PositionActionConfirmDialog
          action={pendingAction}
          onCancel={() => setPendingAction(undefined)}
          onConfirm={() => confirmPendingAction(pendingAction)}
        />
      ) : null}
    </ExecutionContext>
  );
}

function useExecutionContext(errorMessage: string): ExecutionContextValue {
  return useRequiredContext(ExecutionContext, errorMessage);
}

/** The portfolio's own record of one position; undefined once the snapshot no longer lists it. */
function findPortfolioPosition(
  portfolioStore: BridgeSessionStores['portfolio'],
  positionId: string,
): OpenPosition | undefined {
  const positions = portfolioStore.getState().portfolio?.positions;
  return positions?.find((item) => (item.positionId || item.ticket) === positionId);
}

/** The close/cancel outcome line as its own leaf, so the provider itself subscribes to no command state. */
function ExecutionErrorNotice({ store }: { store: FieldStore<ExecutionStoreState> }) {
  const closeCancelStatus = useStore(store, (state) => state.closeCancelStatus);
  useErrorNotification(closeCancelStatus?.text);
  return null;
}

export function useExecutionRuntime(): ExecutionCommandState & ExecutionProviderActions {
  const { store, actions } = useExecutionContext('Execution hooks must be used inside ExecutionProvider.');
  const state = useStore(
    store,
    useShallow((current) => ({
      executionQueue: current.executionQueue,
      closingTarget: current.closingTarget,
      closeCancelStatus: current.closeCancelStatus,
    })),
  );
  return { ...state, ...actions };
}

/** Commands only: a caller that fires or registers actions never re-renders on execution state. */
export function useExecutionActions(): ExecutionProviderActions {
  return useExecutionContext('Execution actions must be used inside ExecutionProvider.').actions;
}

/** The live dispatch gate alone, so its consumer never re-renders on any other command state. */
export function useExecutionDispatchEnabled(): boolean {
  const { store } = useExecutionContext('Execution dispatch state must be used inside ExecutionProvider.');
  return useStore(store, (state) => state.executionQueue?.dispatchEnabled === true);
}

/** Close-position status and actions used by the portfolio panel. */
export function useExecutionPortfolio(): PortfolioActions {
  const { store, actions } = useExecutionContext('Portfolio execution actions must be used inside ExecutionProvider.');
  const state = useStore(
    store,
    useShallow((current) => ({
      closingTarget: current.closingTarget,
      closeCancelStatus: current.closeCancelStatus,
    })),
  );
  return {
    ...state,
    requestClosePosition: actions.requestClosePosition,
    confirmPositionClose: actions.confirmPositionClose,
    confirmPositionReverse: actions.confirmPositionReverse,
  };
}
