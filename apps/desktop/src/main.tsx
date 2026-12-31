import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppWorkspaceView } from './features/app-workspace/AppWorkspaceView';
import { SideDrawerProvider } from './features/side-drawers/SideDrawerProvider';
import { initAppTheme } from './shared/theme/appTheme';
import { offersTextEditing } from './shared/ui/textEditing/textEditingTarget';
import { ErrorNotificationsProvider } from './shared/ui/notification/ErrorNotifications';
import '@fontsource-variable/inter/index.css';
import 'virtual:palette.css';
import './styles.css';

/**
 * Production builds install this: the WebView's default context menu has no use in the app, and on macOS it holds the
 * main thread while open, so Tauri events stop arriving and the chart freezes. Text-editing targets keep it for copy
 * and paste, and dev builds leave it alone so Inspect Element reaches the dev tools.
 */
function suppressNativeContextMenu(root: Document): void {
  root.addEventListener('contextmenu', (event) => {
    if (!offersTextEditing(event.target)) {
      event.preventDefault();
    }
  });
}

// Dev keeps the native menu for Inspect Element; production suppresses it because it freezes the chart on macOS.
if (import.meta.env.DEV) {
  (
    window as unknown as { __suppressNativeContextMenu?: typeof suppressNativeContextMenu }
  ).__suppressNativeContextMenu = suppressNativeContextMenu;
} else {
  suppressNativeContextMenu(document);
}

initAppTheme();

// Text drawn in a substitute font would shift the layout once the bundled one arrives, so the app waits for it.
// A font that cannot be loaded must not keep the app closed: it then draws with the next font of the list.
await document.fonts.load('1em "Inter Variable"').catch(() => undefined);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorNotificationsProvider>
      <SideDrawerProvider>
        <AppWorkspaceView />
      </SideDrawerProvider>
    </ErrorNotificationsProvider>
  </StrictMode>,
);
