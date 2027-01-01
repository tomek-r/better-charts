import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppWorkspaceView } from './features/app-workspace/AppWorkspaceView';
import { ErrorScreenToolbar } from './features/app-workspace/ErrorScreenToolbar';
import { SideDrawerProvider } from './features/side-drawers/SideDrawerProvider';
import { loadAppFont } from './shared/theme/appFont';
import { initAppTheme } from './shared/theme/appTheme';
import { offersTextEditing } from './shared/ui/textEditing/textEditingTarget';
import { AppErrorBoundary } from './shared/ui/errorBoundary/AppErrorBoundary';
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

await loadAppFont(document.fonts);

function reloadWindow(): void {
  window.location.reload();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary onReload={reloadWindow} toolbar={<ErrorScreenToolbar onReload={reloadWindow} />}>
      <ErrorNotificationsProvider>
        <SideDrawerProvider>
          <AppWorkspaceView />
        </SideDrawerProvider>
      </ErrorNotificationsProvider>
    </AppErrorBoundary>
  </StrictMode>,
);
