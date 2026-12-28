import { useEffect, useRef } from 'react';
import { ResetViewIcon, SettingsIcon } from '../../../shared/ui/icons/sharedIcons';
import { useAppPlatform } from '../../settings/AppSettingsProvider';
import { resetViewShortcutLabel } from './resetViewShortcutLabel';

/**
 * The menu of the chart's right-click: the entry that restores the view the chart showed when it loaded,
 * then the one that opens the chart's settings.
 */
export function ChartContextMenu({
  onResetView,
  onOpenSettings,
  onCloseChart,
}: {
  onResetView: () => void;
  onOpenSettings: () => void;
  onCloseChart?: () => void;
}) {
  const resetItem = useRef<HTMLButtonElement>(null);
  const platform = useAppPlatform();
  useEffect(() => {
    resetItem.current?.focus();
  }, []);

  return (
    <div className="ticket-menu chart-context-menu" role="menu" aria-label="Chart">
      <button ref={resetItem} type="button" role="menuitem" className="ticket-menu-item" onClick={onResetView}>
        <ResetViewIcon className="chart-context-menu-icon" />
        <span className="chart-context-menu-label">Reset chart view</span>
        {platform && <kbd className="chart-context-menu-shortcut">{resetViewShortcutLabel(platform)}</kbd>}
      </button>
      <div role="separator" className="chart-context-menu-separator" />
      <button type="button" role="menuitem" className="ticket-menu-item" onClick={onOpenSettings}>
        <SettingsIcon className="chart-context-menu-icon" />
        <span className="chart-context-menu-label">Settings</span>
      </button>
      {onCloseChart && (
        <>
          <div role="separator" className="chart-context-menu-separator" />
          <button type="button" role="menuitem" className="ticket-menu-item" onClick={onCloseChart}>
            <svg
              className="chart-context-menu-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
            <span className="chart-context-menu-label">Close chart</span>
          </button>
        </>
      )}
    </div>
  );
}
