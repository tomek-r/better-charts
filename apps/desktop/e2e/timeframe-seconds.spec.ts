import { expect, test } from '@playwright/test';
import config from '../../../config/timeframes.json' with { type: 'json' };
import { timeframeSeconds } from '../src/shared/bridge/timeframes';

/**
 * The span rule on its own, with no page fixture: every code the shared config lists must get
 * from `timeframeSeconds` the seconds that same entry advertises, so the JSON cannot drift.
 */

test('each configured wire code derives the seconds its config entry lists', () => {
  for (const entry of config.timeframes) {
    expect(timeframeSeconds(entry.code), `derived seconds of ${entry.code}`).toBe(entry.seconds);
  }
});
