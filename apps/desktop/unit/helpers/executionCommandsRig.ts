import { renderHook } from '@testing-library/react';
import type { ChartController } from '../../src/features/chart/engine/surface/chartController';
import type { PositionOverlayState } from '../../src/features/chart/engine/trading/positionOverlayTypes';
import { createSharedBridgeStores } from '../../src/features/bridge/bridgeSessionStores';
import {
  useExecutionCommands,
  type ExecutionCommandActions,
  type ExecutionStoreState,
} from '../../src/features/execution/useExecutionCommands';
import type { AccountSnapshot, PendingModification } from '../../src/shared/bridge/types';
import { createFieldStore, type FieldStore } from '../../src/shared/store/fieldStore';

/** The staged draft the hook's pending setter writes. */
export interface StagedDraftState {
  pendingModification: PendingModification | undefined;
}

/** The stores and actions one mounted command hook leaves behind. */
export interface ExecutionCommandsRig {
  /** The command state store the hook writes. */
  readonly store: FieldStore<ExecutionStoreState>;
  /** The staged draft the hook's pending setter writes. */
  readonly pending: FieldStore<StagedDraftState>;
  /** The actions the hook returned on its committed render. */
  readonly commands: ExecutionCommandActions;
}

export interface ExecutionCommandsRigOptions {
  /** The account the bridge holds; `undefined` leaves the command with no account to address. */
  readonly account: AccountSnapshot | undefined;
  /** The draft staged before the command runs, if any. */
  readonly draft: PendingModification | undefined;
  /** The overlay state the chart draws its drag from. */
  readonly overlay: { current: PositionOverlayState };
  /** The chart the commands repaint; `current: null` leaves no chart open. */
  readonly chart: { current: ChartController | null };
}

/** Mounts the command actions on real stores: an idle command state, the staged draft and the bridge's account. */
export function mountExecutionCommandsRig(options: ExecutionCommandsRigOptions): ExecutionCommandsRig {
  const store = createFieldStore<ExecutionStoreState>({
    executionQueue: undefined,
    closingTarget: undefined,
    closeCancelStatus: undefined,
  });
  const pending = createFieldStore<StagedDraftState>({ pendingModification: options.draft });
  const accountStore = createSharedBridgeStores().account;
  accountStore.setField('account', options.account);
  const hook = renderHook(() =>
    useExecutionCommands({
      accountStore,
      setPendingModification: (action) => pending.setField('pendingModification', action),
      positionOverlayState: options.overlay,
      chart: options.chart,
      store,
    }),
  );
  return { store, pending, commands: hook.result.current };
}
