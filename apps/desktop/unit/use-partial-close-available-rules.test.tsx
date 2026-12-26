// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';

import { usePartialCloseAvailable } from '../src/features/partial-close/usePartialCloseAvailable';
import type { BridgeState } from '../src/shared/bridge/types';
import { connectionSessionOf, readInBridgeSession } from './helpers/bridgeConnectionFake';
import { connectedStatusOf } from './helpers/tradingData';

afterEach(cleanup);

interface AvailabilityRule {
  name: string;
  state: BridgeState;
  capability: boolean | undefined;
  expected: boolean;
}

const availabilityRules: AvailabilityRule[] = [
  { name: 'capability negotiated', state: 'connected', capability: true, expected: true },
  { name: 'capability refused', state: 'connected', capability: false, expected: false },
  { name: 'capability absent', state: 'connected', capability: undefined, expected: false },
  { name: 'negotiated while offline', state: 'disconnected', capability: true, expected: true },
];

/** The hook's answer for one rule, read inside the real bridge scope with no page involved. */
function partialCloseAnswer(rule: AvailabilityRule): boolean {
  const status = connectedStatusOf({ state: rule.state, partialClose: rule.capability, marketSession: undefined });
  return readInBridgeSession(connectionSessionOf(status), usePartialCloseAvailable);
}

test('usePartialCloseAvailable answers yes only when partial close was negotiated', () => {
  for (const rule of availabilityRules) {
    expect(partialCloseAnswer(rule), rule.name).toBe(rule.expected);
  }
});
