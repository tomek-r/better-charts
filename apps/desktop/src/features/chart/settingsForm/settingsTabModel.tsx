import type { ComponentType } from 'react';
import type { ChartDrawingPointRule } from '../engine/drawings/toolDrawings';
import type { SettingInputDefinition, SettingValue, SettingValues } from '../engine/settings/settingInputs';
import type { SettingsSchema } from '../engine/settings/settingsSchema';
import { CoordinatesTab, type CoordinateEditing } from './coordinates/CoordinatesTab';
import { InputsTab } from './inputs/InputsTab';
import { StyleTab } from './style/StyleTab';
import { TextTab } from './text/TextTab';
import { VisibilityTab, type TimeframeVisibilityEditing } from './visibility/VisibilityTab';

/** The id of the Coordinates tab, which the dialog opens when the tool refuses the saved anchors. */
export const COORDINATES_TAB_ID = 'coordinates';

/** The id of the Visibility tab, which an indicator's "Visibility on intervals" command opens. */
export const VISIBILITY_TAB_ID = 'visibility';

/**
 * What a tool declares for its dialog: its settings, the anchors each drawing holds, and whether it earns a
 * Visibility tab without anchors.
 */
export interface SettingsFormSchema extends SettingsSchema {
  readonly points?: ChartDrawingPointRule;
  /** Set by a settings target that has no anchors but can still be limited to some timeframes (an indicator). */
  readonly timeframeVisibility?: 'editable';
}

/** What every tab's content is given: the tool's declaration, the merged draft values, the anchors, and the ways to edit them. */
export interface SettingsPanelProps {
  readonly settings: SettingsFormSchema;
  readonly values: SettingValues;
  readonly onChange: (key: string, value: SettingValue) => void;
  readonly coordinates: CoordinateEditing;
  readonly timeframeVisibility: TimeframeVisibilityEditing;
}

/** One tab of the dialog; another tab is one more entry in `buildSettingsTabs`. */
export interface SettingsTab {
  readonly id: string;
  readonly title: string;
  readonly Panel: ComponentType<SettingsPanelProps>;
}

/**
 * The input ids the Text tab edits itself. A tool declaring the `text` input earns that tab, and only
 * then does the Inputs tab leave these out so the same setting is not offered twice; a tool without a
 * Text tab keeps them in its Inputs tab.
 */
export const TEXT_TAB_INPUT_IDS: ReadonlySet<string> = new Set([
  'text',
  'textColor',
  'fontSize',
  'textBold',
  'textItalic',
  'textVAlign',
  'textHAlign',
  'textOrientation',
]);

/** Whether a tool declares the `text` input that earns it a Text tab. */
function hasTextTab(inputs: readonly SettingInputDefinition[]): boolean {
  return inputs.some((definition) => definition.id === 'text');
}

/** A hidden input is stored like any other but edited nowhere, so the dialog offers it no tab and no row. */
function isOfferedByDialog(definition: SettingInputDefinition): boolean {
  return definition.kind !== 'string' || definition.hidden !== true;
}

/** The inputs the Inputs tab shows: every offered one, less the Text tab's own when the tool has that tab. */
function inputsTabDefinitions(inputs: readonly SettingInputDefinition[]): readonly SettingInputDefinition[] {
  const offered = inputs.filter(isOfferedByDialog);
  return hasTextTab(inputs) ? offered.filter((definition) => !TEXT_TAB_INPUT_IDS.has(definition.id)) : offered;
}

function InputsPanel({ settings: { inputs = [] }, values, onChange }: SettingsPanelProps) {
  return <InputsTab definitions={inputsTabDefinitions(inputs)} values={values} onChange={onChange} />;
}

function StylePanel({ settings: { styles = [] }, values, onChange }: SettingsPanelProps) {
  return <StyleTab definitions={styles} values={values} onChange={onChange} />;
}

function TextPanel({ settings: { inputs = [] }, values, onChange }: SettingsPanelProps) {
  return <TextTab definitions={inputs} values={values} onChange={onChange} />;
}

function CoordinatesPanel({ settings: { points }, coordinates }: SettingsPanelProps) {
  return points === undefined ? null : <CoordinatesTab anchor={points.anchor} {...coordinates} />;
}

function VisibilityPanel({ timeframeVisibility }: SettingsPanelProps) {
  return <VisibilityTab {...timeframeVisibility} />;
}

/** The tabs a tool's declaration earns, in tab order: a tab with nothing to show is not built. */
export function buildSettingsTabs({
  inputs = [],
  styles = [],
  points,
  timeframeVisibility,
}: SettingsFormSchema): SettingsTab[] {
  const tabs: SettingsTab[] = [];
  if (inputsTabDefinitions(inputs).length > 0) {
    tabs.push({ id: 'inputs', title: 'Inputs', Panel: InputsPanel });
  }
  if (styles.length > 0) {
    tabs.push({ id: 'style', title: 'Style', Panel: StylePanel });
  }
  if (hasTextTab(inputs)) {
    tabs.push({ id: 'text', title: 'Text', Panel: TextPanel });
  }
  if (points !== undefined && points.coordinates !== 'hidden') {
    tabs.push({ id: COORDINATES_TAB_ID, title: 'Coordinates', Panel: CoordinatesPanel });
  }
  // A tool that anchors drawings places them, and every placed drawing can be hidden per timeframe; an
  // indicator anchors nothing but can be limited to some timeframes all the same.
  if (points !== undefined || timeframeVisibility === 'editable') {
    tabs.push({ id: VISIBILITY_TAB_ID, title: 'Visibility', Panel: VisibilityPanel });
  }
  return tabs;
}
