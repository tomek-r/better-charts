import { SettingsIcon } from './topbarIcons';

/** Opens the app settings dialog. */
export function AppSettingsButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button className="settings-trigger" aria-label="App settings" onClick={onOpen}>
      <SettingsIcon />
    </button>
  );
}
