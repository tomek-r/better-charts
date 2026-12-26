// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { expect, test } from 'vitest';
import {
  ACCEPTED_MARKET_CHECK,
  ACCEPTED_MARKET_ORDER_FIELDS,
  clearPendingRecordWhileSizing,
  renderBrokerActionsRig,
  seedAcceptedMarketTicket,
} from './helpers/brokerActionsWorld';
import { installTauriHostPerTest } from './helpers/tauriHostPerTest';

/** What one rejected check request shows, from the error the host rejects it with. */
const REJECTED_CHECK_CASES: readonly { name: string; message: string; expected: string }[] = [
  {
    name: 'a padded reason',
    message: '  broker rejected the check  ',
    expected: 'OrderCheck could not be requested: broker rejected the check',
  },
  { name: 'no reason', message: '   ', expected: 'OrderCheck could not be requested.' },
];

/** The host every case runs against; a command a case did not script is one that should never have been sent. */
const currentHost = installTauriHostPerTest();

test('a check request clears the last check and its error and sends the draft', async () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.session.stores, rig.stores);
  act(() => {
    rig.stores.broker.setState({ orderCheckError: 'OrderCheck failed.' });
  });
  currentHost().replies.request_order_check = () => undefined;

  await rig.requestOrderCheck();

  expect(currentHost().calls).toEqual([
    {
      command: 'request_order_check',
      payload: { ...ACCEPTED_MARKET_ORDER_FIELDS, draftVersion: 3 },
    },
  ]);
  const broker = rig.stores.broker.getState();
  expect(broker.orderCheck).toBeUndefined();
  expect(broker.orderCheckError).toBeUndefined();
  expect(broker.orderCheckLoading).toBe(true);
});

test('a check whose pending entry is cleared while sizing runs sends nothing', async () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.session.stores, rig.stores);
  clearPendingRecordWhileSizing(rig.stores);

  await expect(rig.requestOrderCheck()).resolves.toBeUndefined();

  expect(currentHost().calls).toEqual([]);
});

for (const checkCase of REJECTED_CHECK_CASES) {
  test(`a check rejected with ${checkCase.name} shows the request failure and stops loading`, async () => {
    const rig = renderBrokerActionsRig();
    seedAcceptedMarketTicket(rig.session.stores, rig.stores);
    currentHost().replies.request_order_check = () => {
      throw new Error(checkCase.message);
    };

    await rig.requestOrderCheck();

    const broker = rig.stores.broker.getState();
    expect(broker.orderCheckError).toBe(checkCase.expected);
    expect(broker.orderCheckLoading).toBe(false);
  });
}

test('a rejection of a check whose pending entry was cleared writes no error and keeps loading', async () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.session.stores, rig.stores);
  currentHost().replies.request_order_check = () => {
    rig.stores.coordination.orderCheckPending.current = undefined;
    throw new Error('late rejection');
  };

  await expect(rig.requestOrderCheck()).resolves.toBeUndefined();

  const broker = rig.stores.broker.getState();
  expect(broker.orderCheckError).toBeUndefined();
  expect(broker.orderCheckLoading).toBe(true);
});

test('a draft the accepted check no longer echoes sends no submit command', async () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.session.stores, rig.stores);
  act(() => {
    rig.stores.broker.setState({ orderCheck: { ...ACCEPTED_MARKET_CHECK, volume: '0.20' } });
  });

  await rig.submitOrder('buy');

  expect(currentHost().calls).toEqual([]);
});

test('a ticket already submitting another side sends no second submit command', async () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.session.stores, rig.stores);
  act(() => {
    rig.stores.broker.setState({ submittingSide: 'sell' });
  });

  await rig.submitOrder('buy');

  expect(currentHost().calls).toEqual([]);
});

test('a submit marks its side while the command is in flight', () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.session.stores, rig.stores);
  currentHost().replies.submit_order = () => new Promise<void>(() => undefined);

  void rig.submitOrder('buy');

  expect(rig.stores.broker.getState().submittingSide).toBe('buy');
});

test('a rejected submit reports its dispatch status and clears the submitting side', async () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.session.stores, rig.stores);
  currentHost().replies.submit_order = () => {
    throw new Error('dispatch is disabled by the owner');
  };

  await rig.submitOrder('buy');

  const broker = rig.stores.broker.getState();
  expect(broker.submitStatus).toEqual({
    kind: 'locked',
    text: 'Dispatch locked — nothing was sent to MT5. Owner approval required.',
  });
  expect(broker.submittingSide).toBeUndefined();
});
