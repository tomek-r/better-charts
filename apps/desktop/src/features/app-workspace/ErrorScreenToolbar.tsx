import { isTauri } from '@tauri-apps/api/core';
import { useEffect } from 'react';
import { ErrorNotifications, ErrorNotificationsProvider } from '../../shared/ui/notification/ErrorNotifications';
import { Notification } from '../../shared/ui/notification/Notification';
import { AppWindowControls } from '../chart-tabs/AppWindowControls';
import { showsWindowControls } from '../chart-tabs/showsWindowControls';
import { useWindowChrome } from '../chart-tabs/useWindowChrome';
import {
  AppSettingsProvider,
  useAppPlatform,
  useAppSettingsActions,
  useSetupGuideOpen,
  useSetupGuideStep,
} from '../settings/AppSettingsProvider';
import { AppSettingsSurfaces } from '../settings/AppSettingsSurfaces';
import { SetupGuideStep } from '../settings/useAppSettings';
import { AppSettingsButton } from '../topbar/AppSettingsButton';

function ErrorScreenTitlebar() {
  const tauriAvailable = isTauri();
  const platform = useAppPlatform();
  const chrome = useWindowChrome(tauriAvailable);
  const showWindowControls = showsWindowControls(tauriAvailable, platform);

  return (
    <div className="error-screen-titlebar" data-tauri-drag-region="">
      {showWindowControls && <AppWindowControls chrome={chrome} />}
    </div>
  );
}

function ErrorScreenSettingsButton() {
  const { openSettings } = useAppSettingsActions();

  return <AppSettingsButton onOpen={openSettings} />;
}

function ReloadAfterInstall({ onReload }: { onReload: () => void }) {
  const setupGuideOpen = useSetupGuideOpen();
  const setupGuideStep = useSetupGuideStep();

  useEffect(() => {
    if (setupGuideOpen && setupGuideStep === SetupGuideStep.Connect) {
      onReload();
    }
  }, [setupGuideOpen, setupGuideStep, onReload]);

  return null;
}

/**
 * The error screen's own chrome: the app's providers went down with the crash, so it brings its own.
 * The setup guide's Connect step waits for a bridge session this screen does not have, so reaching it
 * reloads the window and the app connects.
 */
export function ErrorScreenToolbar({ onReload }: { onReload: () => void }) {
  return (
    <ErrorNotificationsProvider>
      <AppSettingsProvider tauriAvailable={isTauri()}>
        <ReloadAfterInstall onReload={onReload} />
        <div className="error-screen-toolbar" data-tauri-drag-region="">
          <ErrorScreenTitlebar />
          <ErrorScreenSettingsButton />
        </div>
        <AppSettingsSurfaces />
        <Notification.Region>
          <ErrorNotifications />
        </Notification.Region>
      </AppSettingsProvider>
    </ErrorNotificationsProvider>
  );
}
