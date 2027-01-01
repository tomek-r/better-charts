import { AppSettingsDialog } from './AppSettingsDialog';
import { useAppSettingsView, useSetupGuideRevision } from './AppSettingsProvider';
import { LazySetupGuideModal } from './setup/setup-guide-modal/LazySetupGuideModal';

/**
 * The settings dialog and the setup guide. It reads only the settings store, so it also works where
 * no bridge session exists.
 */
export function AppSettingsSurfaces() {
  const settings = useAppSettingsView();
  const guideRevision = useSetupGuideRevision();

  if (!settings.isOpen) {
    // The guide also opens on its own (a first launch without the EA, or an outdated MT5 component
    // that locks the window), with no settings dialog underneath it.
    return settings.setupGuideOpen ? (
      <LazySetupGuideModal
        key={guideRevision}
        onClose={settings.closeSetupGuide}
        onFinished={settings.finishSetupGuide}
        finishing={settings.setupGuideFinishing}
        standalone
      />
    ) : null;
  }

  return (
    <AppSettingsDialog
      settings={settings.settings}
      loadRequest={settings.loadRequest}
      closing={settings.closing}
      guideOpen={settings.setupGuideOpen}
      guideFinishing={settings.setupGuideFinishing}
      loadError={settings.loadError}
      onClose={settings.close}
      onOpenGuide={settings.openSetupGuide}
      onCloseGuide={settings.closeSetupGuide}
      onGuideFinished={settings.finishSetupGuide}
      onExited={settings.exited}
      onSaved={settings.saved}
    />
  );
}
