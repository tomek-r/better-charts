import { createContext, useMemo, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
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
import { useChartResources } from '../chart/ChartWorkspaceProvider';

type PortfolioActions = Pick<ExecutionCommandState, 'closingTarget' | 'closeCancelStatus' | 'requestClosePosition'>;

interface ExecutionContextValue {
  store: FieldStore<ExecutionStoreState>;
  actions: ExecutionCommandActions;
}

const ExecutionContext = createContext<ExecutionContextValue | null>(null);

export function ExecutionProvider({ children }: { children: ReactNode }) {
  const { account: accountStore } = useBridgeSessionStores();
  const { chart, positionOverlayState, setPendingModification } = useChartResources();
  const [store] = useState(() =>
    createFieldStore<ExecutionStoreState>({
      executionQueue: undefined,
      closingTarget: undefined,
      closeCancelStatus: undefined,
    }),
  );
  const execution = useExecutionCommands({ accountStore, setPendingModification, positionOverlayState, chart, store });
  const actions = useStableActions<ExecutionCommandActions>({
    setExecutionQueue: execution.setExecutionQueue,
    runCloseCancel: execution.runCloseCancel,
    requestClosePosition: execution.requestClosePosition,
    requestCancelOrder: execution.requestCancelOrder,
    requestModifyDraft: execution.requestModifyDraft,
  });
  const contextValue = useMemo(() => ({ store, actions }), [actions, store]);

  return (
    <ExecutionContext value={contextValue}>
      <ExecutionErrorNotice store={store} />
      {children}
    </ExecutionContext>
  );
}

function useExecutionContext(errorMessage: string): ExecutionContextValue {
  return useRequiredContext(ExecutionContext, errorMessage);
}

/** The close/cancel outcome line as its own leaf, so the provider itself subscribes to no command state. */
function ExecutionErrorNotice({ store }: { store: FieldStore<ExecutionStoreState> }) {
  const closeCancelStatus = useStore(store, (state) => state.closeCancelStatus);
  useErrorNotification(closeCancelStatus?.text);
  return null;
}

export function useExecutionRuntime(): ExecutionCommandState {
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
export function useExecutionActions(): ExecutionCommandActions {
  return useExecutionContext('Execution actions must be used inside ExecutionProvider.').actions;
}

/** The live dispatch gate alone, so its consumer never re-renders on any other command state. */
export function useExecutionDispatchEnabled(): boolean {
  const { store } = useExecutionContext('Execution dispatch state must be used inside ExecutionProvider.');
  return useStore(store, (state) => state.executionQueue?.dispatchEnabled === true);
}

/** Close-position status and action used by the portfolio panel. */
export function useExecutionPortfolio(): PortfolioActions {
  const { store, actions } = useExecutionContext('Portfolio execution actions must be used inside ExecutionProvider.');
  const state = useStore(
    store,
    useShallow((current) => ({
      closingTarget: current.closingTarget,
      closeCancelStatus: current.closeCancelStatus,
    })),
  );
  return { ...state, requestClosePosition: actions.requestClosePosition };
}
