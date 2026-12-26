import { expect, test } from '@playwright/test';

import { BridgeRefusal, bridgeRefusal } from '../src/shared/bridge/bridgeRefusal';
import type { BridgeStatus } from '../src/shared/bridge/types';

type RefusalCase = {
  name: string;
  status: BridgeStatus;
  refusal: BridgeRefusal | undefined;
};

const refusalCases: RefusalCase[] = [
  {
    name: 'connected with an outdated component',
    status: { state: 'connected', componentOutdated: true },
    refusal: BridgeRefusal.ComponentOutdated,
  },
  {
    name: 'connected with a current component',
    status: { state: 'connected', componentOutdated: false },
    refusal: undefined,
  },
  { name: 'connected with no outdated flag', status: { state: 'connected' }, refusal: undefined },
  {
    name: 'connected, token mismatch ignored',
    status: { state: 'connected', tokenMismatch: true },
    refusal: undefined,
  },
  { name: 'disconnected', status: { state: 'disconnected' }, refusal: undefined },
  { name: 'connecting', status: { state: 'connecting' }, refusal: undefined },
  {
    name: 'disconnected carrying a token mismatch',
    status: { state: 'disconnected', tokenMismatch: true },
    refusal: undefined,
  },
  {
    name: 'connecting session carrying an outdated component',
    status: { state: 'connecting', componentOutdated: true },
    refusal: undefined,
  },
  { name: 'protocol error with no cause', status: { state: 'protocol_error' }, refusal: BridgeRefusal.Other },
  {
    name: 'protocol error from a token mismatch',
    status: { state: 'protocol_error', tokenMismatch: true },
    refusal: BridgeRefusal.TokenMismatch,
  },
  {
    name: 'protocol error from an outdated component',
    status: { state: 'protocol_error', componentOutdated: true },
    refusal: BridgeRefusal.ComponentOutdated,
  },
  {
    name: 'protocol error carrying both flags',
    status: { state: 'protocol_error', componentOutdated: true, tokenMismatch: true },
    refusal: BridgeRefusal.TokenMismatch,
  },
  {
    name: 'protocol error with a false token mismatch',
    status: { state: 'protocol_error', tokenMismatch: false },
    refusal: BridgeRefusal.Other,
  },
  {
    name: 'protocol error with a false outdated component',
    status: { state: 'protocol_error', componentOutdated: false },
    refusal: BridgeRefusal.Other,
  },
];

test('bridgeRefusal names the refusal behind a bridge status', () => {
  for (const refusalCase of refusalCases) {
    expect(bridgeRefusal(refusalCase.status), refusalCase.name).toBe(refusalCase.refusal);
  }
});

test('BridgeRefusal carries the text its surfaces show', () => {
  expect(BridgeRefusal.TokenMismatch).toBe('token-mismatch');
  expect(BridgeRefusal.ComponentOutdated).toBe('component-outdated');
  expect(BridgeRefusal.Other).toBe('other');
});
