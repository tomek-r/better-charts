import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect } from 'vitest';
import type { BridgeSession } from '../../src/features/bridge/bridgeSession';
import type { PartialCloseChipPort } from '../../src/features/chart/engine/trading/partialCloseChipPort';
import type { ChartWorkspace } from '../../src/features/chart/workspace/chartWorkspace';
import { ChartPartialClose } from '../../src/features/partial-close/ChartPartialClose';
import { executionScopesOf } from './executionScopes';
import { createTicketTree } from './ticketTree';

export interface PartialCloseRig {
  /** The bridge session the chart reads its symbol, portfolio and capability from. */
  readonly session: BridgeSession;
  /** The chart workspace: the chip port the panel registers lives here. */
  readonly workspace: ChartWorkspace;
  /** The port the painted ▾ chip calls, as the host registered it. */
  port(): PartialCloseChipPort | undefined;
  /** Drops the host the way the chart pane unmounts it. */
  unmount(): void;
}

/**
 * Mounts the chart's partial-close host under the scopes the app mounts it in, with `beside` rendered next to it.
 * The workspace and bridge session are the ones the ticket tree builds, fresh for each call; the ticket's order
 * provider is not part of the partial-close host, so only those two are taken from the tree.
 */
export function renderPartialCloseHost(beside?: ReactNode): PartialCloseRig {
  const { workspace, session } = createTicketTree();
  const view = render(
    <>
      <ChartPartialClose />
      {beside}
    </>,
    { wrapper: executionScopesOf(workspace, session) },
  );
  return { session, workspace, port: () => workspace.partialCloseChipPortRef.current, unmount: view.unmount };
}

/** Asserts the chip port holds back the full close of the position whose form is open, and of no other. */
export function expectFormPinnedTo(rig: PartialCloseRig, pinnedPositionId: string, freePositionId: string): void {
  expect(rig.port()?.isFullCloseBlocked(pinnedPositionId)).toBe(true);
  expect(rig.port()?.isFullCloseBlocked(freePositionId)).toBe(false);
}

/** jsdom has no layout, so the form's bring-into-view on mount has nothing to scroll. */
export function stubScrollIntoView(): void {
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = () => undefined;
  }
}
