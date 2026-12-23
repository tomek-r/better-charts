import { useEffect, useEffectEvent, useRef, useState, type SubmitEvent } from 'react';
import type { ChartDrawingPoint } from '../engine/drawings/drawingRecord';
import type { TimeModel } from '../engine/bars/timeModel';
import type { SettingValue, SettingValues } from '../engine/settings/settingInputs';
import {
  DEFAULT_TIMEFRAME_VISIBILITY,
  sameTimeframeVisibility,
  type DrawingTimeframeVisibility,
} from '../engine/drawings/timeframeVisibility';
import { areSettingValuesValid, withStoredValuesForInvalidInactiveInputs } from '../engine/settings/settingsSchema';
import { ModalDialogButton } from '../../../shared/ui/dialog/ModalDialog';
import { buildResetSettingValues } from './resetSettingValues';
import { SettingsDefaultsMenu } from './SettingsDefaultsMenu';
import { SettingsTabs } from './SettingsTabs';
import { buildSettingsTabs, COORDINATES_TAB_ID, type SettingsFormSchema } from './settingsTabModel';
import { useCoordinateDraft } from './coordinates/useCoordinateDraft';

/** The no-anchor default, one list so a form without anchors keeps a stable prop. */
const NO_POINTS: readonly ChartDrawingPoint[] = [];

export interface SettingsFormProps {
  /** What the tool declares; each part that has content earns a tab. */
  readonly settings: SettingsFormSchema;
  /** The settings the form starts from, inputs and flattened styles together, read once when the dialog opened. */
  readonly initialValues: SettingValues;
  /** The anchors the drawing holds, read once when the dialog opened; they fill the Coordinates tab. */
  readonly initialPoints?: readonly ChartDrawingPoint[];
  /**
   * The loaded bars, read once when the dialog opened: a bar-anchored tool names its times as slots of them,
   * and without them the Coordinates tab still edits a clock.
   */
  readonly timeModel?: TimeModel;
  /** The timeframes the drawing paints on, read once when the dialog opened; it fills the Visibility tab. */
  readonly initialTimeframeVisibility?: DrawingTimeframeVisibility;
  /** The tab the form opens on; the first tab while it is undefined or names no tab the tool built. */
  readonly initialTabId?: string;
  /**
   * Called with the draft, as OK would save it, whenever an edit leaves every value valid; a form without
   * it previews nothing.
   */
  readonly onPreview?: (values: SettingValues) => void;
  /**
   * Called with the edited anchors whenever an edit makes them read as a different, valid set, so the owner
   * can show them on the drawing as they are typed; a form without it previews no anchors.
   */
  readonly onPreviewPoints?: (points: readonly ChartDrawingPoint[]) => void;
  /**
   * The edited settings, then the edited anchors and the edited timeframe setting, each only when it
   * differs from the stored one. Answers false when the tool refused the anchors: the form then stays
   * open with the user's edits and says so.
   */
  readonly onSave: (
    values: SettingValues,
    points?: readonly ChartDrawingPoint[],
    timeframeVisibility?: DrawingTimeframeVisibility,
  ) => boolean;
  readonly onCancel: () => void;
}

/**
 * The settings form itself, apart from the dialog shell so it can be mounted on its own: one tab per part
 * the tool declares, settings and anchors edited together, and OK disabled while any value or coordinate
 * still fails its kind.
 */
export function SettingsForm({
  settings,
  initialValues,
  initialPoints = NO_POINTS,
  timeModel,
  initialTimeframeVisibility = DEFAULT_TIMEFRAME_VISIBILITY,
  initialTabId,
  onPreview,
  onPreviewPoints,
  onSave,
  onCancel,
}: SettingsFormProps) {
  const [values, setValues] = useState(initialValues);
  const [selectedTabId, setSelectedTabId] = useState<string | undefined>(initialTabId);
  const coordinates = useCoordinateDraft(initialPoints, settings.points, timeModel);
  // The draft of the drawing's timeframe setting; only a value that differs from the stored one is saved.
  const [timeframeVisibilityDraft, setTimeframeVisibilityDraft] = useState(initialTimeframeVisibility);
  const timeframeVisibility = {
    value: timeframeVisibilityDraft,
    onChange: setTimeframeVisibilityDraft,
    changedValue: () =>
      sameTimeframeVisibility(timeframeVisibilityDraft, initialTimeframeVisibility)
        ? undefined
        : timeframeVisibilityDraft,
  };

  // The draft previews as it is edited, as OK would save it: every edit previews at once, an invalid one shows
  // nothing, and a form without `onPreview` has nothing to say.
  const previewsDraft = onPreview !== undefined;
  // An owner may hand a new `initialValues` object on every render, so that prop's identity says nothing
  // about an untouched draft; the draft the form opened with, taken once, does.
  const openedWith = useRef(values);
  const previewSettledDraft = useEffectEvent(() => {
    if (values === openedWith.current || !areSettingValuesValid(settings, values)) {
      return;
    }
    onPreview?.(withStoredValuesForInvalidInactiveInputs(settings, values, initialValues));
  });
  // Keyed on the draft alone: a preview rewrites the settings read here, which must not preview again.
  useEffect(() => {
    if (!previewsDraft) {
      return;
    }
    previewSettledDraft();
  }, [values, previewsDraft]);
  // The rows the form opened with, taken once: the draft object's identity says nothing about an edit, the
  // row list's does, so an untouched Coordinates tab previews nothing. A caller may hand a new
  // `onPreviewPoints` on every render, so the effect follows the rows alone.
  const openedRowsRef = useRef(coordinates.rows);
  const previewEditedPoints = useEffectEvent(() => {
    if (coordinates.rows === openedRowsRef.current || !coordinates.valid || onPreviewPoints === undefined) {
      return;
    }
    const nextPoints = coordinates.changedPoints() ?? initialPoints;
    onPreviewPoints?.(nextPoints);
  });
  useEffect(() => {
    previewEditedPoints();
  }, [coordinates.rows]);
  const change = (key: string, value: SettingValue) => {
    setValues((current) => ({ ...current, [key]: value }));
  };
  // The menu rebuilds the draft only: the anchors and the timeframe setting, and the save itself, are untouched.
  // A hidden input keeps its draft value, since the dialog offers no field that could set it back.
  const resetToDefaults = () => setValues((current) => buildResetSettingValues(settings, current));
  const tabs = buildSettingsTabs(settings);
  const valid = areSettingValuesValid(settings, values) && coordinates.valid;
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const savedValues = withStoredValuesForInvalidInactiveInputs(settings, values, initialValues);
    if (valid && !onSave(savedValues, coordinates.changedPoints(), timeframeVisibility.changedValue())) {
      coordinates.reject();
      setSelectedTabId(COORDINATES_TAB_ID);
    }
  };
  return (
    <form className="drawing-settings" onSubmit={submit} noValidate>
      {tabs.length === 0 ? (
        <p className="drawing-settings-empty">This tool has no settings yet.</p>
      ) : (
        <SettingsTabs
          tabs={tabs}
          settings={settings}
          selectedId={selectedTabId}
          onSelect={setSelectedTabId}
          values={values}
          onChange={change}
          coordinates={coordinates}
          timeframeVisibility={timeframeVisibility}
        />
      )}
      <div className="modal-dialog-footer">
        <SettingsDefaultsMenu onReset={resetToDefaults} />
        <ModalDialogButton variant="secondary" onClick={onCancel}>
          Cancel
        </ModalDialogButton>
        <ModalDialogButton type="submit" disabled={!valid}>
          OK
        </ModalDialogButton>
      </div>
    </form>
  );
}
