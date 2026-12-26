import { expect, test } from '@playwright/test';
import { describeRejection } from '../src/features/execution/tradeRejection';

/** Exact sentence the module appends per actionable MT5 retcode; a changed letter fails its own case. */
const HINT_CASES: readonly { readonly retcode: number; readonly hint: string }[] = [
  { retcode: 10004, hint: 'The price moved before the broker could fill; try again.' },
  { retcode: 10006, hint: 'The broker rejected the request.' },
  { retcode: 10013, hint: 'The broker considers the request invalid.' },
  { retcode: 10014, hint: 'The volume is invalid for this symbol.' },
  {
    retcode: 10016,
    hint: "SL/TP is too close to the current price or on the wrong side. Move it further away (the broker's minimum distance applies).",
  },
  { retcode: 10018, hint: 'The market is closed.' },
  { retcode: 10019, hint: 'Not enough free margin.' },
  { retcode: 10021, hint: 'There are no quotes to process the request.' },
  { retcode: 10025, hint: 'Nothing to change: the level is already set.' },
  { retcode: 10026, hint: 'The broker has disabled automated trading for this account.' },
  { retcode: 10027, hint: 'Enable Algo Trading in MetaTrader 5.' },
  {
    retcode: 10029,
    hint: "Price is within the broker's freeze level; SL/TP can't be changed this close to the market.",
  },
  { retcode: 10044, hint: 'The broker allows only closing positions right now.' },
];

/** Codes carrying no advice: zero, two unlisted broker codes, and a legacy EA's -1. */
const UNHINTED_RETCODES: readonly number[] = [0, 10005, 10099, -1];

/** Messages with no text of their own, so the module has to build the sentence from the retcode. */
const BLANK_MESSAGES: readonly (string | null | undefined)[] = [undefined, null, '', '   ', '\t\n'];

/** The built sentence per retcode: a missing code reads as unknown, a listed code earns its hint. */
const CODE_ONLY_CASES: readonly {
  readonly retcode: number | null | undefined;
  readonly expected: string;
}[] = [
  { retcode: null, expected: 'Order rejected by MT5 (code unknown).' },
  { retcode: undefined, expected: 'Order rejected by MT5 (code unknown).' },
  { retcode: 0, expected: 'Order rejected by MT5 (code 0).' },
  { retcode: -1, expected: 'Order rejected by MT5 (code -1).' },
  { retcode: 10099, expected: 'Order rejected by MT5 (code 10099).' },
  { retcode: 10018, expected: 'Order rejected by MT5 (code 10018). The market is closed.' },
];

/** EA messages padded with whitespace, and the sentence each one has to end up as. */
const PADDED_MESSAGE_CASES: readonly {
  readonly retcode: number | null | undefined;
  readonly message: string;
  readonly expected: string;
}[] = [
  { retcode: null, message: '  PositionModify failed\n', expected: 'PositionModify failed' },
  { retcode: undefined, message: '\tBroker said no  ', expected: 'Broker said no' },
  { retcode: 10099, message: '  Broker said no\n\n', expected: 'Broker said no' },
  { retcode: 10018, message: '  Denied  ', expected: 'Denied The market is closed.' },
];

test('an actionable retcode appends its hint, one space after the EA message', () => {
  for (const { retcode, hint } of HINT_CASES) {
    const shown = describeRejection({ retcode, message: 'Modify rejected' });
    expect({ retcode, shown }).toEqual({ retcode, shown: `Modify rejected ${hint}` });
  }
});

test('a retcode without advice shows the EA message alone', () => {
  for (const retcode of UNHINTED_RETCODES) {
    expect(describeRejection({ retcode, message: 'PositionModify failed' })).toBe('PositionModify failed');
  }
});

test('a blank EA message is replaced by the sentence the retcode earns', () => {
  for (const { retcode, expected } of CODE_ONLY_CASES) {
    for (const message of BLANK_MESSAGES) {
      const shown = describeRejection({ retcode, message });
      expect({ retcode, message, shown }).toEqual({ retcode, message, shown: expected });
    }
  }
});

test('the EA message is trimmed on both ends before any hint is appended', () => {
  for (const { retcode, message, expected } of PADDED_MESSAGE_CASES) {
    expect({ message, shown: describeRejection({ retcode, message }) }).toEqual({ message, shown: expected });
  }
});
