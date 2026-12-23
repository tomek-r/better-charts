/**
 * How the settings form treats an input its schema hides: the tab it earns and the value a reset keeps.
 */
import { expect, test } from '@playwright/test';
import {
  settingInput,
  type SettingInputDefinition,
  type SettingInputString,
} from '../src/features/chart/engine/settings/settingInputs';
import { buildResetSettingValues } from '../src/features/chart/settingsForm/resetSettingValues';
import { buildSettingsTabs } from '../src/features/chart/settingsForm/settingsTabModel';

const PERIOD_DEFAULT = 14;
const PERIOD_TYPED = 40;
const HIDDEN_VALUE_STORED = 'stored';
const HIDDEN_VALUE_TYPED = 'as the draft stands';

/** A value the dialog stores and checks but offers no field for. */
const hiddenInput: SettingInputString = settingInput('string', 'secretKey', 'Secret key', HIDDEN_VALUE_STORED, {
  hidden: true,
});

/** An input the Inputs tab shows, so a schema declaring it earns that tab. */
const shownInput: SettingInputDefinition = settingInput('int', 'period', 'Period', PERIOD_DEFAULT);

test('a schema whose only input is hidden builds no Inputs tab', () => {
  expect(buildSettingsTabs({ inputs: [hiddenInput] })).toEqual([]);
});

test('a hidden input beside a shown one still earns the Inputs tab', () => {
  const tabIds = buildSettingsTabs({ inputs: [hiddenInput, shownInput] }).map(({ id }) => id);
  expect(tabIds).toEqual(['inputs']);
});

test('a reset keeps the hidden value of the draft and resets the other inputs', () => {
  const settings = { inputs: [hiddenInput, shownInput] };
  const draft = { secretKey: HIDDEN_VALUE_TYPED, period: PERIOD_TYPED };
  expect(buildResetSettingValues(settings, draft)).toEqual({
    secretKey: HIDDEN_VALUE_TYPED,
    period: PERIOD_DEFAULT,
  });
});

test('a schema without a hidden input resets every input to its default', () => {
  const settings = { inputs: [shownInput] };
  expect(buildResetSettingValues(settings, { period: PERIOD_TYPED })).toEqual({ period: PERIOD_DEFAULT });
});
