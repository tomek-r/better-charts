// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';

import { useBridgeRefusal, useBridgeRefusalMessage } from '../src/features/bridge/useBridgeRefusal';
import { BridgeRefusal } from '../src/shared/bridge/bridgeRefusal';
import type { BridgeStatus } from '../src/shared/bridge/types';
import { connectionSessionOf, readInBridgeSession } from './helpers/bridgeConnectionFake';
import { connectedStatusOf } from './helpers/tradingData';

afterEach(cleanup);

const TOKEN_MISMATCH_MESSAGE = 'The EA presented a token that does not match App settings.';
const OUTDATED_MESSAGE = 'The installed bridge EA is older than this app.';
const OTHER_REFUSAL_MESSAGE = 'The bridge refused the EA connection.';
const CONNECTED_OUTDATED_MESSAGE = 'Connected, and the history reader is older than this app.';
const CONNECTED_MESSAGE = 'Connected to the EA.';
const DISCONNECTED_MESSAGE = 'Waiting for the local bridge to start.';

const connectedStatus = connectedStatusOf({ message: CONNECTED_MESSAGE, marketSession: undefined });
const connectedOutdatedStatus = connectedStatusOf({
  message: CONNECTED_OUTDATED_MESSAGE,
  componentOutdated: true,
  marketSession: undefined,
});
const connectedCurrentStatus = connectedStatusOf({
  message: CONNECTED_MESSAGE,
  componentOutdated: false,
  marketSession: undefined,
});
const mismatchStatus: BridgeStatus = {
  state: 'protocol_error',
  message: TOKEN_MISMATCH_MESSAGE,
  tokenMismatch: true,
};
const mismatchOutdatedStatus: BridgeStatus = {
  state: 'protocol_error',
  message: TOKEN_MISMATCH_MESSAGE,
  tokenMismatch: true,
  componentOutdated: true,
};
const outdatedStatus: BridgeStatus = {
  state: 'protocol_error',
  message: OUTDATED_MESSAGE,
  componentOutdated: true,
};
const otherRefusalStatus: BridgeStatus = { state: 'protocol_error', message: OTHER_REFUSAL_MESSAGE };
const unflaggedRefusalStatus: BridgeStatus = {
  state: 'protocol_error',
  message: OTHER_REFUSAL_MESSAGE,
  tokenMismatch: false,
  componentOutdated: false,
};
const silentRefusalStatus: BridgeStatus = { state: 'protocol_error' };
const disconnectedStatus: BridgeStatus = { state: 'disconnected', message: DISCONNECTED_MESSAGE };
const connectingStatus: BridgeStatus = { state: 'connecting' };

type RefusalCase = {
  name: string;
  status: BridgeStatus;
  expected: BridgeRefusal | undefined;
};

type MessageCase = {
  name: string;
  status: BridgeStatus;
  kind: BridgeRefusal;
  expected: string | undefined;
};

const refusalCases: RefusalCase[] = [
  {
    name: 'connected with an outdated component',
    status: connectedOutdatedStatus,
    expected: BridgeRefusal.ComponentOutdated,
  },
  { name: 'connected with a current component', status: connectedStatus, expected: undefined },
  { name: 'connected with the outdated flag false', status: connectedCurrentStatus, expected: undefined },
  { name: 'protocol error with a token mismatch', status: mismatchStatus, expected: BridgeRefusal.TokenMismatch },
  {
    name: 'token mismatch outranks an outdated component',
    status: mismatchOutdatedStatus,
    expected: BridgeRefusal.TokenMismatch,
  },
  {
    name: 'protocol error with an outdated component',
    status: outdatedStatus,
    expected: BridgeRefusal.ComponentOutdated,
  },
  { name: 'protocol error without a known cause', status: otherRefusalStatus, expected: BridgeRefusal.Other },
  { name: 'protocol error with both flags false', status: unflaggedRefusalStatus, expected: BridgeRefusal.Other },
  { name: 'disconnected', status: disconnectedStatus, expected: undefined },
  { name: 'connecting', status: connectingStatus, expected: undefined },
];

const messageCases: MessageCase[] = [
  {
    name: 'the token mismatch it owns',
    status: mismatchStatus,
    kind: BridgeRefusal.TokenMismatch,
    expected: TOKEN_MISMATCH_MESSAGE,
  },
  {
    name: 'the outdated component it owns',
    status: outdatedStatus,
    kind: BridgeRefusal.ComponentOutdated,
    expected: OUTDATED_MESSAGE,
  },
  {
    name: 'the other refusal it owns',
    status: otherRefusalStatus,
    kind: BridgeRefusal.Other,
    expected: OTHER_REFUSAL_MESSAGE,
  },
  {
    name: 'the outdated component of a connected session',
    status: connectedOutdatedStatus,
    kind: BridgeRefusal.ComponentOutdated,
    expected: CONNECTED_OUTDATED_MESSAGE,
  },
  {
    name: 'a kind the token mismatch is not',
    status: mismatchStatus,
    kind: BridgeRefusal.ComponentOutdated,
    expected: undefined,
  },
  {
    name: 'a kind the other refusal is not',
    status: otherRefusalStatus,
    kind: BridgeRefusal.TokenMismatch,
    expected: undefined,
  },
  {
    name: 'no refusal while disconnected',
    status: disconnectedStatus,
    kind: BridgeRefusal.TokenMismatch,
    expected: undefined,
  },
  {
    name: 'no refusal while connected',
    status: connectedStatus,
    kind: BridgeRefusal.ComponentOutdated,
    expected: undefined,
  },
  {
    name: 'a refusal whose status carries no words',
    status: silentRefusalStatus,
    kind: BridgeRefusal.Other,
    expected: undefined,
  },
];

type ConnectionReading = {
  refusal: BridgeRefusal | undefined;
  message: string | undefined;
};

/**
 * Both hooks read the same connection status, so one render reports both; `kind` only picks whose words
 * `useBridgeRefusalMessage` looks for.
 */
function readConnection(status: BridgeStatus, kind: BridgeRefusal): ConnectionReading {
  return readInBridgeSession(connectionSessionOf(status), () => ({
    refusal: useBridgeRefusal(),
    message: useBridgeRefusalMessage(kind),
  }));
}

test('useBridgeRefusal reports the refusal kind behind the connection status', () => {
  for (const refusalCase of refusalCases) {
    const reading = readConnection(refusalCase.status, BridgeRefusal.Other);
    expect(reading.refusal, refusalCase.name).toBe(refusalCase.expected);
  }
});

test('useBridgeRefusalMessage reports the bridge words only for the refusal kind it owns', () => {
  for (const messageCase of messageCases) {
    const reading = readConnection(messageCase.status, messageCase.kind);
    expect(reading.message, messageCase.name).toBe(messageCase.expected);
  }
});
