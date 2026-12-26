import { expect, test } from '@playwright/test';
import {
  MAX_CUSTOM_COLORS,
  addCustomColor,
  loadCustomColors,
  saveCustomColors,
} from '../src/shared/ui/colorPicker/savedCustomColors';

/**
 * The rules the user's custom colour list keeps, called directly rather than through the picker: newest
 * first, one copy of each colour, never more than MAX_CUSTOM_COLORS, and storage that is missing, malformed,
 * unreadable or holding no list yielding no colours. color-picker.spec.ts drives the same rules through the
 * dialog; these cases pin each rule and its boundary on its own.
 */

/** The localStorage key the list is kept under. */
const COLORS_KEY = 'better-charts.custom-colors.v1';

/** Ten distinct stored colours, newest first, so the last one is the colour a full list drops. */
const STORED_COLORS = [
  '#000000',
  '#111111',
  '#222222',
  '#333333',
  '#444444',
  '#555555',
  '#666666',
  '#777777',
  '#888888',
  '#999999',
];

/** Storage that answers every read with `storedJson` and records the keys it was asked for. */
function readStorage(storedJson: string | null): { storage: Pick<Storage, 'getItem'>; keysRead: string[] } {
  const keysRead: string[] = [];
  return {
    keysRead,
    storage: {
      getItem: (key) => {
        keysRead.push(key);
        return storedJson;
      },
    },
  };
}

/** The entries that hold no list of colours, each labelled for the case a failure reports. */
const UNREADABLE_ENTRIES: readonly { readonly label: string; readonly storedJson: string | null }[] = [
  { label: 'a missing entry', storedJson: null },
  { label: 'text that is no JSON', storedJson: '#4caf50' },
  { label: 'a JSON string', storedJson: '"#4caf50"' },
  { label: 'a JSON number', storedJson: '42' },
  { label: 'a JSON object', storedJson: '{"first":"#4caf50"}' },
  { label: 'JSON null', storedJson: 'null' },
];

test('addCustomColor puts a lower-case colour in front of an empty list', () => {
  expect(addCustomColor([], '#4CAF50')).toEqual(['#4caf50']);
});

test('addCustomColor moves an earlier copy of the colour to the front, once', () => {
  const colors = ['#112233', '#4caf50', '#aabbcc'];

  expect(addCustomColor(colors, '#4CAF50')).toEqual(['#4caf50', '#112233', '#aabbcc']);
});

test('addCustomColor keeps the new colour and nine stored ones when the list holds nine', () => {
  const stored = STORED_COLORS.slice(0, MAX_CUSTOM_COLORS - 1);

  expect(addCustomColor(stored, '#4CAF50')).toEqual(['#4caf50', ...stored]);
});

test('addCustomColor drops the oldest colour when the list already holds ten', () => {
  expect(addCustomColor(STORED_COLORS, '#4CAF50')).toEqual(['#4caf50', ...STORED_COLORS.slice(0, -1)]);
});

test('the stored colours load back in their stored order', () => {
  const { storage, keysRead } = readStorage('["#4caf50","#112233","#aabbcc"]');

  expect(loadCustomColors(storage)).toEqual(['#4caf50', '#112233', '#aabbcc']);
  expect(keysRead).toEqual([COLORS_KEY]);
});

test('repeated stored colours load once, lower-case, at their first position', () => {
  const { storage } = readStorage('["#AABBCC","#112233","#aabbcc"]');

  expect(loadCustomColors(storage)).toEqual(['#aabbcc', '#112233']);
});

test('a stored entry that is no hex colour is dropped', () => {
  const { storage } = readStorage('["#4caf50","nope"]');

  expect(loadCustomColors(storage)).toEqual(['#4caf50']);
});

test('a stored entry that is not a string is dropped even when it reads as a colour', () => {
  const { storage } = readStorage('[["#112233"]]');

  expect(loadCustomColors(storage)).toEqual([]);
});

for (const { label, storedJson } of UNREADABLE_ENTRIES) {
  test(`${label} loads as no colours`, () => {
    const { storage } = readStorage(storedJson);

    expect(loadCustomColors(storage)).toEqual([]);
  });
}

test('storage that throws when read loads as no colours', () => {
  const storage: Pick<Storage, 'getItem'> = {
    getItem: () => {
      throw new Error('storage is unavailable');
    },
  };

  expect(loadCustomColors(storage)).toEqual([]);
});

test('saveCustomColors writes the list as JSON under the custom colours key', () => {
  const writes: { key: string; value: string }[] = [];
  const storage: Pick<Storage, 'setItem'> = {
    setItem: (key, value) => {
      writes.push({ key, value });
    },
  };

  saveCustomColors(['#4CAF50', '#112233'], storage);

  expect(writes).toEqual([{ key: COLORS_KEY, value: '["#4CAF50","#112233"]' }]);
});
