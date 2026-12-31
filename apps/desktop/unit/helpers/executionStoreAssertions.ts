import { expect } from 'vitest';
import type { ExecutionStoreState } from '../../src/features/execution/useExecutionCommands';
import type { FieldStore } from '../../src/shared/store/fieldStore';

/** Asserts the command surface is idle again: no outcome line left to render and no command held in flight. */
export function expectCommandSurfaceIdle(store: FieldStore<ExecutionStoreState>): void {
  expect(store.getState().closeCancelStatus).toBeUndefined();
  expect(store.getState().closingTarget).toBeUndefined();
}
