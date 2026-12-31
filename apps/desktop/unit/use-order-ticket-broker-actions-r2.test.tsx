// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { expect, test } from 'vitest';
import {
  ACCEPTED_MARKET_ORDER_FIELDS,
  IDLE_LOCKED_QUEUE_VIEW,
  IDLE_OPEN_QUEUE_VIEW,
  renderBrokerActionsRig,
  seedAcceptedMarketTicket,
  settleAction,
} from './helpers/brokerActionsWorld';
import { installTauriHostPerTest } from './helpers/tauriHostPerTest';

/** The host every case runs against; a command a case did not script is one that should never have been sent. */
const currentHost = installTauriHostPerTest();

test('a one-click submit of a blocked ticket reports the ticket wording and sends nothing', () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.bridge, rig.stores);
  rig.queue(IDLE_OPEN_QUEUE_VIEW);
  act(() => {
    rig.stores.draft.setState({ stagedOnChart: false });
  });

  act(() => {
    rig.submitOneClickOrder('buy');
  });

  expect(rig.stores.broker.getState().submitStatus).toEqual({
    kind: 'error',
    text: 'Staged order was cleared from the chart — stage it again to send.',
  });
  expect(currentHost().calls).toEqual([]);
});

test('a one-click submit of a submittable ticket sends the accepted check draft', async () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.bridge, rig.stores);
  rig.queue(IDLE_OPEN_QUEUE_VIEW);
  currentHost().replies.submit_order = () => undefined;

  await settleAction(() => rig.submitOneClickOrder('buy'));

  expect(currentHost().calls).toEqual([
    {
      command: 'submit_order',
      payload: { draftId: 'draft-2', ...ACCEPTED_MARKET_ORDER_FIELDS },
    },
  ]);
});

test('a check request of a ticket with no staged order resolves and sends nothing', async () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.bridge, rig.stores);
  act(() => {
    rig.stores.draft.setState({ stagedOnChart: false });
  });

  await expect(rig.requestOrderCheck()).resolves.toBeUndefined();

  expect(currentHost().calls).toEqual([]);
  expect(rig.stores.broker.getState().orderCheckLoading).toBe(false);
});

test('a submit with no order check resolves and sends nothing', async () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.bridge, rig.stores);
  act(() => {
    rig.stores.broker.setState({ orderCheck: undefined });
  });

  await expect(rig.submitOrder('buy')).resolves.toBeUndefined();

  expect(currentHost().calls).toEqual([]);
  expect(rig.stores.broker.getState().submittingSide).toBeUndefined();
});

test('one-click with dispatch disabled reports the dispatch gate and requests no check', () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.bridge, rig.stores);
  rig.queue(IDLE_LOCKED_QUEUE_VIEW);

  act(() => {
    rig.startOneClickOrder();
  });

  expect(rig.stores.broker.getState().submitStatus).toEqual({
    kind: 'error',
    text: 'Order dispatch is disabled. Check trading permissions and reconciliation.',
  });
  expect(rig.stores.coordination.oneClickAutoSubmitRef.current).toBeUndefined();
  expect(currentHost().calls).toEqual([]);
});

test('one-click with an idle open queue arms the next generation and requests the check', async () => {
  const rig = renderBrokerActionsRig();
  seedAcceptedMarketTicket(rig.bridge, rig.stores);
  rig.queue(IDLE_OPEN_QUEUE_VIEW);
  currentHost().replies.request_order_check = () => undefined;

  await settleAction(() => rig.startOneClickOrder());

  expect(rig.stores.coordination.oneClickAutoSubmitRef.current).toEqual({ generation: 1, side: 'buy' });
  expect(rig.stores.broker.getState().submitStatus).toBeUndefined();
  expect(currentHost().calls.map((call) => call.command)).toEqual(['request_order_check']);
});
