import { expect, test } from '@playwright/test';

import { dispatchStatusFromError, type DispatchStatus } from '../src/features/execution/dispatchStatus';

const LOCKED_TEXT = 'Dispatch locked — nothing was sent to MT5. Owner approval required.';
const LOCKED_STATUS: DispatchStatus = { kind: 'locked', text: LOCKED_TEXT };

type RejectionCase = {
  name: string;
  text: string;
};

const lockedRejections: RejectionCase[] = [
  { name: 'exact disabled phrase', text: 'dispatch is disabled' },
  { name: 'uppercase disabled phrase', text: 'DISPATCH IS DISABLED' },
  { name: 'mixed case inside a sentence', text: 'Order failed: Dispatch Is Disabled for this symbol' },
  { name: 'phrase padded with spaces', text: '  dispatch is disabled  ' },
  { name: 'phrase glued to a leading word', text: 'xdispatch is disabled' },
];

const otherFailures: RejectionCase[] = [
  { name: 'unrelated failure', text: 'gateway timeout' },
  { name: 'empty text', text: '' },
  { name: 'phrase missing its last letter', text: 'dispatch is disable' },
  { name: 'phrase with a doubled space', text: 'dispatch  is disabled' },
  { name: 'phrase with words reordered', text: 'disabled dispatch is' },
  { name: 'phrase with an extra word', text: 'dispatch is not disabled' },
  { name: 'padded unrelated failure', text: ' Timeout ' },
  { name: 'inflected verb before is disabled', text: 'dispatched is disabled' },
];

test('dispatchStatusFromError turns a disabled-dispatch rejection into the locked owner-approval line', () => {
  for (const rejectionCase of lockedRejections) {
    expect(dispatchStatusFromError(rejectionCase.text), rejectionCase.name).toEqual(LOCKED_STATUS);
  }
});

test('dispatchStatusFromError keeps the original text for any other failure', () => {
  for (const failureCase of otherFailures) {
    const status = dispatchStatusFromError(failureCase.text);
    expect(status, failureCase.name).toEqual({ kind: 'error', text: failureCase.text });
  }
});
