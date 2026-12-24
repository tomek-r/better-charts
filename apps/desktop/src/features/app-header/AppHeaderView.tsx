import type { AppSettingsData } from '../settings/appSettingsData';
import { useAppPlatform, useAppSettingsActions } from '../settings/AppSettingsProvider';
import { useSideDrawerActions, useSideDrawerOpen } from '../side-drawers/SideDrawerProvider';
import { useSymbolSearchControls } from '../symbol-search/SymbolSearchProvider';
import { TopBar } from '../topbar/TopBar';

/** The symbol-search shortcut as the platform writes it; the handler accepts Cmd or Ctrl on every platform. */
function searchShortcutLabel(platform: AppSettingsData['platform']): string {
  return platform === 'macos' ? '⌘K' : 'Ctrl+K';
}

/** Wires drawer, search and settings controls into the topbar's presentation. */
export function AppHeaderView() {
  const panelOpen = useSideDrawerOpen('tradePanel');
  const { toggleDrawer } = useSideDrawerActions();
  const { openSearch } = useSymbolSearchControls();
  const { openSettings } = useAppSettingsActions();
  const platform = useAppPlatform();

  return (
    <TopBar
      panelOpen={panelOpen}
      searchShortcut={platform && searchShortcutLabel(platform)}
      onTogglePanel={() => toggleDrawer('tradePanel')}
      onOpenSearch={() => openSearch('activeChart')}
      onOpenSettings={openSettings}
    />
  );
}
