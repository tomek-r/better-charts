import { expect, test, type Page } from '@playwright/test';
import type { SettingInputDefinition } from '../src/features/chart/engine/settings/settingInputs';
import { buildSettingsTabs, TEXT_TAB_INPUT_IDS } from '../src/features/chart/settingsForm/settingsTabModel';
import { CHART_TOOL_PLUGINS } from '../src/features/tools/registry';
import { mountSettingsForm } from './helpers/drawingSettingsPage';

/**
 * The text rows a tool's settings dialog offers: every tool declaring a text input without a Text tab
 * keeps it in the Inputs tab, the Price label offers its Font Size row there, and the Text tab shows the
 * alignment menus only for the tools that declare them.
 */

/** The tool names and row labels the page cases look up. */
const PRICE_LABEL_TOOL_NAME = 'Price label';
const COMMENT_TOOL_NAME = 'Comment';
const TRENDLINE_TOOL_NAME = 'Trendline';
const FONT_SIZE_LABEL = 'Font Size';
const VERTICAL_ALIGNMENT_LABEL = 'Vertical Alignment';
const HORIZONTAL_ALIGNMENT_LABEL = 'Horizontal Alignment';
const INPUTS_TAB = 'Inputs';
const TEXT_TAB = 'Text';

type ToolPlugin = (typeof CHART_TOOL_PLUGINS)[number];

/** The tool the registry lists under one label. */
function toolByLabel(label: string): ToolPlugin {
  const tool = CHART_TOOL_PLUGINS.find((candidate) => candidate.label === label);
  if (tool === undefined) {
    throw new Error(`No chart tool has the label ${label}`);
  }
  return tool;
}

/** Whether a tool declares a text input without the `text` input that earns it a Text tab. */
function declaresTextRowWithoutTextTab(inputs: readonly SettingInputDefinition[] | undefined): boolean {
  const declaredIds = new Set((inputs ?? []).map((input) => input.id));
  return !declaredIds.has('text') && [...TEXT_TAB_INPUT_IDS].some((id) => declaredIds.has(id));
}

/** The tools whose text rows must therefore be offered by their Inputs tab. */
const textRowTools = CHART_TOOL_PLUGINS.filter((tool) => declaresTextRowWithoutTextTab(tool.inputs));

/** Mounts the dialog for one tool and opens the named tab. */
async function openSettingsTab(page: Page, tool: ToolPlugin, tab: string): Promise<void> {
  await mountSettingsForm(page, { inputs: tool.inputs });
  await page.getByRole('tab', { name: tab, exact: true }).click();
}

test('every tool that declares a text row without a Text tab offers an Inputs tab', () => {
  expect(textRowTools.length).toBeGreaterThan(0);
  for (const tool of textRowTools) {
    expect(buildSettingsTabs({ inputs: tool.inputs }).map((tab) => tab.id)).toContain('inputs');
  }
});

test('the Price label dialog offers Font Size on its Inputs tab', async ({ page }) => {
  await openSettingsTab(page, toolByLabel(PRICE_LABEL_TOOL_NAME), INPUTS_TAB);

  await expect(page.getByLabel(FONT_SIZE_LABEL, { exact: true })).toBeVisible();
});

test('a Comment Text tab shows no alignment menu', async ({ page }) => {
  await openSettingsTab(page, toolByLabel(COMMENT_TOOL_NAME), TEXT_TAB);

  await expect(page.getByLabel(VERTICAL_ALIGNMENT_LABEL, { exact: true })).toHaveCount(0);
  await expect(page.getByLabel(HORIZONTAL_ALIGNMENT_LABEL, { exact: true })).toHaveCount(0);
});

test('a Trendline Text tab shows both alignment menus', async ({ page }) => {
  await openSettingsTab(page, toolByLabel(TRENDLINE_TOOL_NAME), TEXT_TAB);

  await expect(page.getByLabel(VERTICAL_ALIGNMENT_LABEL, { exact: true })).toBeVisible();
  await expect(page.getByLabel(HORIZONTAL_ALIGNMENT_LABEL, { exact: true })).toBeVisible();
});
