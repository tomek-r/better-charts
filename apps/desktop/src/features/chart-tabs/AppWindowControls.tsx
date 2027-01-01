import type { WindowChromeState } from './useWindowChrome';
import { WindowControls } from './WindowControls';

/** The minimize, maximize and close buttons of a window whose frame the app draws itself. */
export function AppWindowControls({ chrome }: { chrome: WindowChromeState }) {
  return (
    <WindowControls
      maximized={chrome.maximized}
      onMinimize={chrome.minimize}
      onToggleMaximize={chrome.toggleMaximize}
      onClose={chrome.close}
    />
  );
}
