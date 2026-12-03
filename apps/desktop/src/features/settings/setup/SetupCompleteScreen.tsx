import { useCallback, useEffect, useRef } from 'react';
import { useExitAnimation } from '../../../shared/ui/animation/useExitAnimation';
import {
  useAppSettingsActions,
  useSettingsDialogOpen,
  useSetupCompleteOverSetupScreen,
  useSetupCompleteShown,
} from '../AppSettingsProvider';
import { SetupCompleteIcon } from './SetupCompleteIcon';

function SetupCompleteDialog() {
  const setupCompleteOverSetupScreen = useSetupCompleteOverSetupScreen();
  const isOpen = useSettingsDialogOpen();
  const { dismissSetupComplete } = useAppSettingsActions();
  const happyTradingButton = useRef<HTMLButtonElement>(null);
  const screenRoot = useRef<HTMLDivElement>(null);
  const { exiting: leaving, startExit } = useExitAnimation(screenRoot);

  // The screen fades out on its own and only leaves the workspace once it is gone.
  const leave = useCallback(() => startExit(dismissSetupComplete), [dismissSetupComplete, startExit]);

  // The settings dialog below plays its exit animation after this screen mounts and hands focus
  // back to its own trigger as it unmounts, so the screen claims the focus once that dialog is gone.
  useEffect(() => {
    happyTradingButton.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      event.preventDefault();
      leave();
    };
    window.addEventListener('keydown', dismissOnEscape, true);
    return () => window.removeEventListener('keydown', dismissOnEscape, true);
  }, [leave]);

  const overSetupScreenClass = setupCompleteOverSetupScreen ? ' setup-complete-over-screen' : '';
  const leavingClass = leaving ? ' is-leaving' : '';
  return (
    <div
      ref={screenRoot}
      className={`bridge-screen setup-complete-screen${overSetupScreenClass}${leavingClass}`}
      role="dialog"
      aria-modal="true"
      aria-label="Setup complete"
    >
      <div className="bridge-screen-content setup-complete-content">
        <SetupCompleteIcon />
        <button
          ref={happyTradingButton}
          type="button"
          className="modal-dialog-button primary"
          autoFocus
          onClick={leave}
        >
          Happy trading
        </button>
      </div>
    </div>
  );
}

/**
 * The bridge answered while the guide was open: the workspace waits blurred behind the finished
 * screen, whose button takes the screen away and leaves the chart.
 */
export function SetupCompleteScreen() {
  const setupCompleteShown = useSetupCompleteShown();
  if (!setupCompleteShown) {
    return null;
  }
  // Mounting the dialog per showing gives every showing a fresh exit state.
  return <SetupCompleteDialog />;
}
