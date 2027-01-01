// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest';
import config from '../../../config/mq5-versions.json' with { type: 'json' };
import {
  forgetMt5VersionsVerified,
  rememberMt5VersionsVerified,
  requiredMt5VersionsVerified,
} from '../src/features/settings/setup/verifiedMt5Versions';

const VERIFIED_MT5_VERSIONS_KEY = 'better-charts.verified-mt5-versions';
const REQUIRED_VERSIONS = `${config.expertAdviserVersion}/${config.historyReaderVersion}`;

const UNVERIFIED_STORED_VALUES = [
  { name: 'another version string', value: JSON.stringify('0.000/0.000') },
  { name: 'malformed JSON', value: '{' },
  { name: 'a non-string value', value: '42' },
];

afterEach(() => {
  localStorage.clear();
});

test('nothing stored reads as not verified', () => {
  expect(requiredMt5VersionsVerified()).toBe(false);
});

test('remembering stores the required versions under the verified key', () => {
  rememberMt5VersionsVerified();

  expect(requiredMt5VersionsVerified()).toBe(true);
  expect(localStorage.getItem(VERIFIED_MT5_VERSIONS_KEY)).toBe(JSON.stringify(REQUIRED_VERSIONS));
});

test('forgetting the versions reads as not verified', () => {
  rememberMt5VersionsVerified();

  forgetMt5VersionsVerified();

  expect(requiredMt5VersionsVerified()).toBe(false);
});

for (const stored of UNVERIFIED_STORED_VALUES) {
  test(`${stored.name} stored reads as not verified`, () => {
    localStorage.setItem(VERIFIED_MT5_VERSIONS_KEY, stored.value);

    expect(requiredMt5VersionsVerified()).toBe(false);
  });
}
