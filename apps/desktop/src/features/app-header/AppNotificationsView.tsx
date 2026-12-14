import { useState } from 'react';
import { BridgeRefusal } from '../../shared/bridge/bridgeRefusal';
import { Notification } from '../../shared/ui/notification/Notification';
import { ErrorNotifications } from '../../shared/ui/notification/ErrorNotifications';
import { useBridgeRefusalMessage } from '../bridge/useBridgeRefusal';
import {
  useAppSettingsActions,
  useConfigurationNotice,
  useNotificationRevision,
} from '../settings/AppSettingsProvider';

function ConfigurationNotice() {
  const configurationNotice = useConfigurationNotice();
  const notificationRevision = useNotificationRevision();
  const { dismissConfigurationNotice } = useAppSettingsActions();
  if (!configurationNotice) {
    return null;
  }
  return (
    <Notification.Alert key={`error-${notificationRevision}-${configurationNotice}`}>
      <Notification.Message>{configurationNotice}</Notification.Message>
      <Notification.Dismiss label="Dismiss configuration notification" onDismiss={dismissConfigurationNotice} />
    </Notification.Alert>
  );
}

/**
 * The one refusal the bundled MT5 files fix: the installed EA or tick reader is
 * not the version this app requires. It stands in for the plain error toast of
 * that case so the message comes with the fix (the setup guide's automatic
 * install). Dismissal is per message, and the notice disappears on its own once
 * the bridge reaches any other state.
 */
function BridgeComponentOutdatedNotice() {
  const message = useBridgeRefusalMessage(BridgeRefusal.ComponentOutdated);
  const { openSetupGuide } = useAppSettingsActions();
  const [dismissed, setDismissed] = useState<string>();
  if (!message || message === dismissed) {
    return null;
  }
  return (
    <Notification.Alert>
      <Notification.Message>{message}</Notification.Message>
      <button type="button" className="primary-button notification-action" onClick={() => openSetupGuide()}>
        Update in MT5
      </button>
      <Notification.Dismiss label="Dismiss error notification" onDismiss={() => setDismissed(message)} />
    </Notification.Alert>
  );
}

/** Settings notifications: the configuration error, plus a bridge refusal the bundled files fix. */
export function AppNotificationsView() {
  return (
    <Notification.Region>
      <ErrorNotifications />
      <BridgeComponentOutdatedNotice />
      <ConfigurationNotice />
    </Notification.Region>
  );
}
