import { useTauriAvailable } from '../bridge/bridgeSelectors';
import { useShownTabId } from '../open-charts/chartTabs';
import { useAppPlatform, useMt5UpdateReason } from '../settings/AppSettingsProvider';
import { AppWindowControls } from './AppWindowControls';
import { ChartTabStrip } from './ChartTabStrip';
import { showsWindowControls } from './showsWindowControls';
import { useWindowChrome } from './useWindowChrome';
import './chart-tabs.css';

/**
 * The bar of saved chart groups merged into the window titlebar: native macOS overlay traffic lights
 * sit in its left inset, while Windows and Linux show custom minimize/maximize/close controls on the
 * right. When no group is open yet in Tauri, or MetaTrader 5 has to be updated first (the locked setup
 * guide covers every tab behind it), an empty draggable strip preserves titlebar clearance and keeps the
 * window's own buttons usable: the strip takes the top layer of the lock for as long as the lock holds.
 */
export function ChartTabBar() {
  const shownTabId = useShownTabId();
  const updateLocked = useMt5UpdateReason() !== undefined;
  const platform = useAppPlatform();
  const tauriAvailable = useTauriAvailable();
  const chrome = useWindowChrome(tauriAvailable);

  const macOverlay = tauriAvailable && platform === 'macos' && !chrome.fullscreen;
  const showWindowControls = showsWindowControls(tauriAvailable, platform);
  const barClassName = [
    'chart-tab-bar',
    macOverlay ? 'chart-tab-bar-macos' : '',
    showWindowControls ? 'chart-tab-bar-controls' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const controls = showWindowControls ? <AppWindowControls chrome={chrome} /> : null;

  if (shownTabId === undefined || updateLocked) {
    if (!tauriAvailable) {
      return null;
    }
    // Above the window lock, so the strip and its window buttons stay clickable while a locked guide holds the
    // window: only the strip the lock leaves behind takes that layer (see the layer tokens in tokens.css).
    const stripClassName = updateLocked ? `${barClassName} chart-tab-bar-locked` : barClassName;
    return (
      <div className={stripClassName} data-tauri-drag-region="">
        <div className="chart-tab-drag-spacer" data-tauri-drag-region="" />
        {controls}
      </div>
    );
  }
  return <ChartTabStrip shownTabId={shownTabId} className={barClassName} windowControls={controls} />;
}
