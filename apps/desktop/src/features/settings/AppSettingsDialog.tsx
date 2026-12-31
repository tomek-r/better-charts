import { ErrorNotification } from '../../shared/ui/notification/ErrorNotifications';
import { afterExitAnimation } from '../../shared/ui/animation/afterExitAnimation';
import { ModalDialog, ModalDialogButton, ModalDialogCloseButton } from '../../shared/ui/dialog/ModalDialog';
import { SettingsNav, type SettingsNavTab } from '../../shared/ui/settingsNav/SettingsNav';
import { InfoIcon } from '../../shared/ui/icons/InfoIcon';
import { Suspense, use, useEffect, useRef, useState, type SubmitEvent, type ReactNode } from 'react';
import { LazySetupGuideModal } from './setup/setup-guide-modal/LazySetupGuideModal';
import type { AppSettingsData, DetectedSettingsField } from './appSettingsData';
import { saveAppSettings } from './appSettingsCommands';
import { bridgeSettingsIssue } from './bridgeSettingsValidation';
import { OneClickTradingSection } from './OneClickTradingSection';
import { AppearanceSettingsSection } from './AppearanceSettingsSection';
import { ChartTabsSettingsSection } from './ChartTabsSettingsSection';
import { SettingsCheckboxField, SettingsTextField } from './SettingsTextField';
import { StoredTicksSection } from './StoredTicksSection';
import { AboutSettingsPanel } from './about/AboutSettingsPanel';
import { FRAME_BYTES } from '../../shared/bridge/config';
import type { MT5BridgeSettings } from '../../shared/bridge/types';

/** The glyph the nav shows beside the bridge connection: the two arrows of a two-way link. */
function BridgeGlyph() {
  return '⇄';
}

/** The glyph the nav shows beside trading: the line a position is drawn on. Its ink is small, so it is set larger. */
function TradingGlyph() {
  return <span className="settings-trading-glyph">⌁</span>;
}

/** The glyph the nav shows beside appearance: a half-filled contrast circle matching the 18px stroke icons. */
function AppearanceGlyph() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="12" cy="12" r="9.25" />
      <path d="M12 2.75a9.25 9.25 0 0 0 0 18.5Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** The glyph the nav shows beside tabs: a window with a row of tabs. */
function TabsGlyph() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
      <rect x="2.75" y="4.75" width="18.5" height="14.5" rx="2" />
      <path d="M2.75 9.75h18.5M9 4.75v5M15 4.75v5" />
    </svg>
  );
}

const APP_SETTINGS_TABS = [
  { id: 'mt5Setup', title: 'MT5 setup', Icon: BridgeGlyph },
  { id: 'trading', title: 'Trading', Icon: TradingGlyph },
  { id: 'appearance', title: 'Appearance', Icon: AppearanceGlyph },
  { id: 'tabs', title: 'Tabs', Icon: TabsGlyph },
  { id: 'about', title: 'About', Icon: InfoIcon },
] as const satisfies readonly SettingsNavTab[];

type SettingsCategory = (typeof APP_SETTINGS_TABS)[number]['id'];

const BYTES_PER_MIB = 1024 * 1024;

/** Notes that this load filled the field from an MT5 installation found on this computer. */
function DetectedHint({ detected, field }: { detected: DetectedSettingsField[]; field: DetectedSettingsField }) {
  if (!detected.includes(field)) {
    return null;
  }
  return <span className="settings-detected-hint">Detected on this computer</span>;
}

/** One path row of MT5 setup: the settings field it edits, its label and the detection hint it may carry. */
interface SettingsPathField {
  label: string;
  field: 'terminalPath' | 'wineBinary' | 'winePrefix' | 'configPath';
  detected: DetectedSettingsField | null;
}

/** The two paths MT5 needs where it runs under Wine; on Windows neither row exists. */
const WINE_PATH_FIELDS: readonly SettingsPathField[] = [
  { label: 'Wine binary path', field: 'wineBinary', detected: 'wineBinary' },
  { label: 'Wine prefix path', field: 'winePrefix', detected: 'winePrefix' },
];

/** The backend rejects a save with a readable reason (e.g. an order is in flight); anything else is generic. */
function saveFailureMessage(failure: unknown): string {
  if (typeof failure === 'string' && failure.length > 0) {
    return failure;
  }
  return 'Could not save settings. Check the values and try again.';
}

/** Already settled: once the settings or the load error are in, `use()` returns at once instead of suspending. */
const SETTLED_LOAD: Promise<void> = Promise.resolve();

function SettingsContent({ loadRequest, children }: { loadRequest: Promise<void>; children: ReactNode }) {
  use(loadRequest);
  return children;
}

export function AppSettingsDialog({
  settings,
  loadRequest,
  closing,
  guideOpen,
  guideFinishing,
  loadError,
  onClose,
  onOpenGuide,
  onCloseGuide,
  onGuideFinished,
  onExited,
  onSaved,
}: {
  closing: boolean;
  settings: AppSettingsData | undefined;
  loadRequest: Promise<void>;
  /** The setup guide is opened through the settings store, so other surfaces can open it too. */
  guideOpen: boolean;
  /** The setup completed: the guide fades out slowly before it goes. */
  guideFinishing: boolean;
  loadError: string | undefined;
  onClose: () => void;
  onOpenGuide: () => void;
  onCloseGuide: () => void;
  /** The guide's exit animation ended, so the finished screen may take the window. */
  onGuideFinished: () => void;
  onExited: () => void;
  onSaved: (settings: AppSettingsData) => void;
}) {
  const [editedDraft, setEditedDraft] = useState<MT5BridgeSettings>();
  const draft = editedDraft ?? settings?.mt5BridgeSettings;
  // Detection hints describe the load, so an edit during the session leaves them as they are.
  const detectedFields = settings?.detectedFields ?? [];
  const [category, setCategory] = useState<SettingsCategory>('mt5Setup');
  const [showToken, setShowToken] = useState(false);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const guideTrigger = useRef<HTMLElement | null>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  // Unmounting happens when the backdrop's own exit animation ends; reopening
  // (closing back to false) cancels a pending exit through this cleanup.
  useEffect(() => {
    if (closing) {
      return afterExitAnimation(backdrop.current, onExited);
    }
  }, [closing, onExited]);
  const busy = saving || closing;
  // When the guide closes, return focus to the element that opened it.
  useEffect(() => {
    if (!guideOpen && guideTrigger.current?.isConnected) {
      guideTrigger.current.focus();
    }
  }, [guideOpen]);
  const change = <K extends keyof MT5BridgeSettings>(key: K, value: MT5BridgeSettings[K]) => {
    if (draft) {
      setEditedDraft({ ...draft, [key]: value });
    }
    setError(undefined);
  };
  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!draft || busy) {
      return;
    }
    const issue = bridgeSettingsIssue(draft, settings?.platform);
    if (issue) {
      setCategory('mt5Setup');
      setError(issue);
      return;
    }
    setSaving(true);
    try {
      const next = await saveAppSettings(draft);
      onSaved(next);
    } catch (failure) {
      setError(saveFailureMessage(failure));
    } finally {
      setSaving(false);
    }
  }
  const startupPathFields: SettingsPathField[] = [
    { label: 'MT5 executable path', field: 'terminalPath', detected: 'terminalPath' },
    ...(settings?.platform === 'windows' ? [] : WINE_PATH_FIELDS),
    { label: 'Startup configuration path (optional)', field: 'configPath', detected: null },
  ];
  return (
    <ModalDialog
      title="App settings"
      layout="scrollable"
      size="wide"
      backdropRef={backdrop}
      backdropClassName="settings-backdrop"
      className="settings-dialog"
      bodyClassName="settings-body"
      bodyDisabled={busy}
      closing={closing}
      onDismiss={() => {
        if (!busy) {
          onClose();
        }
      }}
      onSubmit={(event) => void save(event)}
      headerActions={<ModalDialogCloseButton label="Close settings" disabled={busy} onClick={onClose} />}
      actions={
        <>
          <ModalDialogButton variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </ModalDialogButton>
          {/* Both labels share one grid cell, so the button keeps the wider width and Cancel never moves. */}
          <ModalDialogButton type="submit" className="modal-dialog-save" disabled={!draft || busy || !!loadError}>
            <span className="modal-dialog-save-label" data-shown={!saving}>
              Save
            </span>
            <span className="modal-dialog-save-label" data-shown={saving}>
              Saving…
            </span>
          </ModalDialogButton>
        </>
      }
      overlay={
        guideOpen && (
          <LazySetupGuideModal onClose={onCloseGuide} onFinished={onGuideFinished} finishing={guideFinishing} />
        )
      }
    >
      <SettingsNav
        label="Settings categories"
        selection={{ kind: 'page' }}
        tabs={APP_SETTINGS_TABS}
        selectedId={category}
        onSelect={setCategory}
      />
      <div className="settings-content" key={category}>
        {loadError && <ErrorNotification message={loadError} />}
        <Suspense fallback={<p role="status">Loading settings…</p>}>
          <SettingsContent loadRequest={!draft && !loadError ? loadRequest : SETTLED_LOAD}>
            {settings?.firstLaunch && (
              <p className="settings-intro">Welcome to Better Charts. Set up your MT5 connection to get started.</p>
            )}
            {draft && category === 'mt5Setup' && (
              <>
                <h3 className="settings-section-title">
                  Bridge connection
                  <button
                    type="button"
                    className="section-install-button"
                    aria-label="Install in MetaTrader 5"
                    aria-haspopup="dialog"
                    aria-expanded={guideOpen}
                    disabled={busy}
                    onClick={(event) => {
                      guideTrigger.current = event.currentTarget;
                      onOpenGuide();
                    }}
                  >
                    Install
                  </button>
                </h3>
                <SettingsTextField
                  label="Address"
                  value={draft.address}
                  autoComplete="off"
                  onChange={(value) => change('address', value)}
                />
                <p className="settings-hint">Local host and port. Use the same host and port in the EA inputs.</p>
                <SettingsTextField
                  label="Token"
                  type={showToken ? 'text' : 'password'}
                  value={draft.token}
                  autoComplete="off"
                  onChange={(value) => change('token', value)}
                />
                <SettingsCheckboxField label="Show token" checked={showToken} onChange={setShowToken} />
                <p className="settings-hint">
                  Use the identical token in the EA's InpBridgeToken. Saved locally on this device.
                </p>
                <h3>Transfer limits</h3>
                <label className="settings-field">
                  Maximum frame bytes
                  <input
                    type="number"
                    min={FRAME_BYTES.min}
                    max={FRAME_BYTES.max}
                    step="1"
                    value={Number.isNaN(draft.maxFrameBytes) ? '' : draft.maxFrameBytes}
                    onChange={(event) => change('maxFrameBytes', Number(event.target.value))}
                  />
                </label>
                <p className="settings-hint">
                  Negotiated with the EA. Default: {FRAME_BYTES.default} bytes ({FRAME_BYTES.default / BYTES_PER_MIB}{' '}
                  MiB).
                </p>
              </>
            )}
            {draft && category === 'trading' && (
              <>
                <h3>Trading permissions</h3>
                <SettingsCheckboxField
                  label="Allow order execution"
                  checked={draft.tradingEnabled}
                  onChange={(checked) => change('tradingEnabled', checked)}
                />
                <p className="settings-hint">
                  Enable to allow Better Charts to submit, modify, and close trades. MT5, the EA, and the account must
                  also permit trading, and reconciliation must be complete.
                </p>
                <p className="settings-hint">Keep disabled for charting without order execution.</p>
              </>
            )}
            {category === 'trading' && <OneClickTradingSection />}
            {category === 'appearance' && <AppearanceSettingsSection />}
            {category === 'tabs' && <ChartTabsSettingsSection />}
            {category === 'about' && <AboutSettingsPanel />}
            {draft && category === 'mt5Setup' && (
              <>
                <h3>Terminal startup</h3>
                <SettingsCheckboxField
                  label="Start MT5 when Better Charts launches"
                  checked={draft.autoStartMt5}
                  onChange={(checked) => change('autoStartMt5', checked)}
                />
                <p className="settings-hint">Saving settings does not start MT5. Startup runs on the next launch.</p>
                {startupPathFields.map(({ label, field, detected }) => (
                  <SettingsTextField
                    key={field}
                    label={label}
                    value={draft[field]}
                    onChange={(value) => change(field, value)}
                  >
                    {detected !== null && <DetectedHint detected={detectedFields} field={detected} />}
                  </SettingsTextField>
                ))}
                <StoredTicksSection />
              </>
            )}
            {settings && settings.overriddenKeys.length > 0 && (
              <p className="settings-hint">
                Environment or .env values override saved settings: {settings.overriddenKeys.join(', ')}.
              </p>
            )}
            {error && <ErrorNotification message={error} />}
          </SettingsContent>
        </Suspense>
      </div>
    </ModalDialog>
  );
}
