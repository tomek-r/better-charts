// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { BridgeSessionStores } from '../src/features/bridge/bridgeSessionStores';
import { useExecutionRuntime, type ExecutionProviderActions } from '../src/features/execution/ExecutionProvider';
import { setOneClickTrading } from '../src/features/execution/oneClickTrading';
import type { ExecutionCommandState } from '../src/features/execution/useExecutionCommands';
import type { OpenPosition, PortfolioSnapshot } from '../src/shared/bridge/types';
import { createTauriHost, type TauriHost } from './helpers/tauriHost';
import {
  closePositionCall,
  executionAccountOf,
  flushCommand,
  portfolioOnExecutionAccount,
} from './helpers/executionFixtures';
import { executionScopesOf } from './helpers/executionScopes';
import { mediaQueryAnswer } from './helpers/mediaQueryStub';
import { createTicketTree } from './helpers/ticketTree';
import { positionOf } from './helpers/tradingData';

/** The account every command the provider sends is addressed to. */
const ACCOUNT = executionAccountOf();

/** The one position the portfolio lists; a confirmed close or reverse asks about it. */
const OPEN_POSITION: OpenPosition = positionOf({
  ticket: '1001',
  volume: '0.50',
  profit: '50.00',
  volumeMin: undefined,
  volumeStep: undefined,
});

/** The portfolio snapshot that lists OPEN_POSITION on ACCOUNT. */
const PORTFOLIO: PortfolioSnapshot = portfolioOnExecutionAccount([OPEN_POSITION]);

interface ExecutionRig {
  /** The bridge stores the mounted provider reads. */
  readonly stores: BridgeSessionStores;
  /** The runtime of the render that committed last. */
  runtime(): ExecutionCommandState & ExecutionProviderActions;
}

/** Mounts the provider over one bridge session and reads it through the runtime hook. */
function renderExecutionRig(): ExecutionRig {
  const { workspace, session } = createTicketTree();
  const hook = renderHook(() => useExecutionRuntime(), { wrapper: executionScopesOf(workspace, session) });
  return { stores: session.stores, runtime: () => hook.result.current };
}

/** Gives the session the account and the portfolio snapshot a command is addressed to. */
function listPosition(stores: BridgeSessionStores, portfolio: PortfolioSnapshot = PORTFOLIO): void {
  stores.account.setState({ account: ACCOUNT });
  stores.portfolio.setState({ portfolio });
}

/** Asks the provider to close a position, as a portfolio row or a chart chip does. */
function closeDirectly(rig: ExecutionRig, positionId: string, volume?: string): void {
  act(() => {
    rig.runtime().confirmPositionClose(positionId, volume);
  });
}

/** Asks the provider to close the listed position with one-click trading off, so it asks first. */
function openCloseConfirmation(rig: ExecutionRig, volume?: string): void {
  listPosition(rig.stores);
  closeDirectly(rig, OPEN_POSITION.positionId, volume);
}

/** Presses one button of the confirmation dialog the provider is showing. */
function pressDialogButton(label: string): void {
  fireEvent.click(screen.getByRole('button', { name: label }));
}

/** Opens the listed position's close confirmation and confirms it, letting the command settle. */
async function confirmListedClose(): Promise<void> {
  const rig = renderExecutionRig();
  openCloseConfirmation(rig);
  pressDialogButton('Close position');
  await flushCommand();
}

/** jsdom evaluates no media query; the dialog's exit asks this one whether motion is reduced. */
function stubMotionQuery(): void {
  window.matchMedia = (query: string): MediaQueryList => mediaQueryAnswer(query, false);
}

/** The host each case runs against; only a confirmed command may talk to it. */
let host: TauriHost;

beforeEach(() => {
  stubMotionQuery();
  setOneClickTrading(false);
  host = createTauriHost({ close_position: () => null });
});

afterEach(() => {
  cleanup();
  host.restore();
});

test('confirming a close sends the close of the position the dialog named, with no volume', async () => {
  const rig = renderExecutionRig();
  openCloseConfirmation(rig);
  expect(screen.getByRole('heading', { name: 'Close position' })).not.toBeNull();

  pressDialogButton('Close position');
  await flushCommand();

  expect(host.calls).toStrictEqual([closePositionCall(ACCOUNT, OPEN_POSITION.positionId, null)]);
});

test('confirming a close takes the dialog away at once instead of playing its exit', async () => {
  await confirmListedClose();

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Close position' })).toBeNull();
  expect(document.querySelector('.is-closing')).toBeNull();
});

test('a partial close asks first and shows the volume it is about to close', () => {
  const rig = renderExecutionRig();
  openCloseConfirmation(rig, '0.25');

  expect(screen.getByRole('heading', { name: 'Close part of position' })).not.toBeNull();
  expect(screen.getByText('EURUSD BUY, 0.25 units')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Close 0.25 units' })).not.toBeNull();
  expect(host.calls).toStrictEqual([]);
});

test('confirming a reverse hands the listed position to the reverse, not to a close', async () => {
  const rig = renderExecutionRig();
  listPosition(rig.stores);
  act(() => {
    rig.runtime().confirmPositionReverse(OPEN_POSITION.positionId);
  });

  expect(screen.getByRole('heading', { name: 'Reverse position' })).not.toBeNull();
  pressDialogButton('Reverse position');
  await flushCommand();

  // The queue was never read, so the reverse refuses before it sends anything.
  expect(rig.runtime().closeCancelStatus).toStrictEqual({
    kind: 'error',
    text: 'The execution queue is busy; try again once it is idle.',
    source: 'portfolio',
  });
  expect(host.calls).toStrictEqual([]);
});

test('with one-click trading on, a partial close leaves at once with its volume and no dialog', async () => {
  setOneClickTrading(true);
  const rig = renderExecutionRig();
  listPosition(rig.stores);

  closeDirectly(rig, OPEN_POSITION.positionId, '0.25');
  await flushCommand();

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(host.calls).toStrictEqual([closePositionCall(ACCOUNT, OPEN_POSITION.positionId, '0.25')]);
});

test('a close of a position the portfolio no longer lists leaves at once without a dialog', async () => {
  const rig = renderExecutionRig();
  listPosition(rig.stores, { ...PORTFOLIO, positions: [] });

  closeDirectly(rig, '9999');
  await flushCommand();

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(host.calls).toStrictEqual([closePositionCall(ACCOUNT, '9999', null)]);
});
