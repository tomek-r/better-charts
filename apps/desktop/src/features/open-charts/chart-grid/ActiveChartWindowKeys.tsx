import { useEffect } from 'react';
import { useBridgeConnectionSelector, type BridgeConnection } from '../../bridge/bridgeSelectors';
import { BridgeRefusal, bridgeRefusal } from '../../../shared/bridge/bridgeRefusal';
import type { BridgeStatus } from '../../../shared/bridge/types';
import { offersTextEditing } from '../../../shared/ui/textEditing/textEditingTarget';
import { useErrorNotification } from '../../../shared/ui/notification/ErrorNotifications';
import { ChartIndicatorSelectionKeys } from '../../indicators/ChartIndicatorSelectionKeys';
import { useAppPlatform } from '../../settings/AppSettingsProvider';
import { useChartResources } from '../../chart/ChartWorkspaceProvider';
import { useScalesAndLinesShortcuts } from '../../chart/scalesAndLinesMenu/useScalesAndLinesShortcuts';

/** A protocol error nothing else explains is the only thing worth a toast: the setup screen below covers a token
 * mismatch, an outdated component has its own notice, and a completed setup adds its fix to this same toast. */
function protocolErrorToNotify(status: BridgeStatus): string | undefined {
  if (bridgeRefusal(status) !== BridgeRefusal.Other) {
    return undefined;
  }
  return status.message;
}

/** The window's view of the connection: one primitive, so a heartbeat that repeats it re-renders nothing. */
function selectProtocolError({ status }: BridgeConnection): string | undefined {
  return protocolErrorToNotify(status);
}

const RESET_KEY_CODE = 'KeyR';

/** Option+R on macOS, Ctrl+R elsewhere (and while the platform is unknown); no other modifier may be held. */
function isResetViewShortcut(event: KeyboardEvent, macos: boolean): boolean {
  if (event.code !== RESET_KEY_CODE || event.shiftKey || event.metaKey) {
    return false;
  }
  return macos ? event.altKey && !event.ctrlKey : event.ctrlKey && !event.altKey;
}

/**
 * The window's key listeners and the bridge's protocol error, raised once for the chart the window follows: they
 * stand outside the panes, so a key press reaches that chart alone and the error is told a single time.
 */
export function ActiveChartWindowKeys() {
  const protocolError = useBridgeConnectionSelector(selectProtocolError);
  useErrorNotification(protocolError);
  const { chart } = useChartResources();
  const macos = useAppPlatform() === 'macos';
  // Ctrl+R is the WebView's reload key, so a match is always consumed rather than reaching the WebView.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isResetViewShortcut(event, macos) || offersTextEditing(event.target)) {
        return;
      }
      event.preventDefault();
      chart.current?.resetChartView();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chart, macos]);
  useScalesAndLinesShortcuts();
  return <ChartIndicatorSelectionKeys />;
}
