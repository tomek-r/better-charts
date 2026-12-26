import { expect, test } from '@playwright/test';

import { bridgeIdentityKey } from '../src/shared/bridge/bridgeIdentity';
import type { BridgeStatus } from '../src/shared/bridge/types';

type IdentityParts = Pick<BridgeStatus, 'terminal' | 'account' | 'server'>;

/** A case may withhold a part or hand it null, as the wire JSON can, where the status type says undefined. */
type IdentityCase = {
  name: string;
  terminal?: string | null;
  account?: string | null;
  server?: string | null;
  expected: string;
};

const identityCases: IdentityCase[] = [
  { name: 'all parts', terminal: 'T1', account: '5001', server: 'Demo', expected: 'T1|5001|Demo' },
  { name: 'no part', expected: '||' },
  { name: 'no terminal', account: '5001', server: 'Demo', expected: '|5001|Demo' },
  { name: 'no account', terminal: 'T1', server: 'Demo', expected: 'T1||Demo' },
  { name: 'no server', terminal: 'T1', account: '5001', expected: 'T1|5001|' },
  { name: 'only terminal', terminal: 'T1', expected: 'T1||' },
  { name: 'only account', account: '5001', expected: '|5001|' },
  { name: 'only server', server: 'Demo', expected: '||Demo' },
  { name: 'terminal undefined', terminal: undefined, expected: '||' },
  { name: 'account undefined', account: undefined, expected: '||' },
  { name: 'server undefined', server: undefined, expected: '||' },
  { name: 'terminal null', terminal: null, expected: '||' },
  { name: 'account null', account: null, expected: '||' },
  { name: 'server null', server: null, expected: '||' },
  { name: 'every part empty text', terminal: '', account: '', server: '', expected: '||' },
  { name: 'empty terminal text', account: '5001', server: 'Demo', expected: '|5001|Demo' },
  { name: 'separator in terminal', terminal: 'A|B', expected: 'A|B||' },
  { name: 'padded account text', account: '05001', expected: '|05001|' },
  { name: 'untrimmed server text', server: ' Demo ', expected: '|| Demo ' },
];

/** The null cases only reach the key through the wire, so they step past the narrower declared type here. */
function toIdentityParts(identityCase: IdentityCase): IdentityParts {
  const { terminal, account, server } = identityCase;
  return { terminal, account, server } as unknown as IdentityParts;
}

test('bridgeIdentityKey joins the status parts with bars and empty text', () => {
  for (const identityCase of identityCases) {
    const key = bridgeIdentityKey(toIdentityParts(identityCase));
    expect(key, identityCase.name).toBe(identityCase.expected);
  }
});
