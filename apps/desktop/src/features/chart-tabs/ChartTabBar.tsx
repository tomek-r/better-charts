import { useTauriAvailable } from '../bridge/bridgeSelectors';
import { useShownTabId } from '../open-charts/chartTabs';
import { useAppPlatform } from '../settings/AppSettingsProvider';
import { ChartTabStrip } from './ChartTabStrip';
import { useWindowChrome } from './useWindowChrome';
import { WindowControls } from './WindowControls';
import './chart-tabs.css';

/**
 * The bar of saved chart groups merged into the window titlebar: native macOS overlay traffic lights
 * sit in its left inset, while Windows and Linux show custom minimize/maximize/close controls on the
 * right. When no group is open yet in Tauri, an empty draggable strip preserves titlebar clearance.
 */
export function ChartTabBar() {
  const shownTabId = useShownTabId();
  const platform = useAppPlatform();
  const tauriAvailable = useTauriAvailable();
  const chrome = useWindowChrome(tauriAvailable);

  const macOverlay = tauriAvailable && platform === 'macos' && !chrome.fullscreen;
  const showWindowControls = tauriAvailable && platform !== undefined && platform !== 'macos';
  const barClassName = [
    'chart-tab-bar',
    macOverlay ? 'chart-tab-bar-macos' : '',
    showWindowControls ? 'chart-tab-bar-controls' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const controls = showWindowControls ? (
    <WindowControls
      maximized={chrome.maximized}
      onMinimize={chrome.minimize}
      onToggleMaximize={chrome.toggleMaximize}
      onClose={chrome.close}
    />
  ) : null;

  if (shownTabId === undefined) {
    if (!tauriAvailable) {
      return null;
    }
    return (
      <div className={barClassName} data-tauri-drag-region="">
        <div className="chart-tab-drag-spacer" data-tauri-drag-region="" />
        {controls}
      </div>
    );
  }
  return <ChartTabStrip shownTabId={shownTabId} className={barClassName} windowControls={controls} />;
}
