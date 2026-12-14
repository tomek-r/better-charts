import { useCallback, useEffect, useRef } from 'react';
import { useExitAnimation } from '../../../../shared/ui/animation/useExitAnimation';
import { useBackdropDismiss } from '../../../../shared/ui/dialog/useBackdropDismiss';
import { useDraggablePanel } from '../../../../shared/ui/dialog/useDraggablePanel';
import { LoadingMessage } from '../../../../shared/ui/loading/LoadingMessage';
import { popupOwnsKeyboard } from '../../../../shared/ui/popup/popupKeyboardOwnership';
import { useAppSettingsActions, useSetupGuideStep } from '../../AppSettingsProvider';
import { SetupGuideStep } from '../../useAppSettings';
import { useInstallToMt5 } from './installation/useInstallToMt5';
import { FindMt5Step } from './steps/FindMt5Step';
import { InstallStep } from './steps/InstallStep';

import './setup-guide-modal.css';

/** The three steps in order, named the way the indicator and their headings name them. */
const GUIDE_STEPS: { step: SetupGuideStep; name: string }[] = [
  { step: SetupGuideStep.Find, name: 'Find MetaTrader 5' },
  { step: SetupGuideStep.Install, name: 'Install' },
  { step: SetupGuideStep.Connect, name: 'Connect' },
];

/** Where Back goes from a step: nothing before the first one, so it shows no way back. */
const PREVIOUS_STEP: Partial<Record<SetupGuideStep, SetupGuideStep>> = {
  [SetupGuideStep.Install]: SetupGuideStep.Find,
  [SetupGuideStep.Connect]: SetupGuideStep.Install,
};

function GuideCloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <path
        d="M5.2 5.2l7.6 7.6M12.8 5.2L5.2 12.8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

/** Where the guide stands: the current step carries `aria-current`, the others only their name. */
function StepIndicator({ current }: { current: SetupGuideStep }) {
  return (
    <ol className="setup-guide-progress" aria-label="Setup steps">
      {GUIDE_STEPS.map(({ step, name }) => (
        <li key={step} aria-current={step === current ? 'step' : undefined}>
          {name}
        </li>
      ))}
    </ol>
  );
}

const CONNECT_CHECKLIST = [
  'BetterChartsBridge is attached to a chart',
  'The Algo Trading button in the MetaTrader 5 toolbar is on',
  '127.0.0.1 is listed in MetaTrader 5 Tools → Options → Expert Advisors → "Allow WebRequest for listed URL"',
  "The EA uses this app's token (Install and restart MT5 sets it)",
] as const;

/**
 * Step 3: waits for the EA, naming what has to be true in MetaTrader 5 for it to
 * answer. The bridge's own connection finishes the setup while this step is open; a
 * refusal the bridge reports is the bottom-right notices' job, so nothing here repeats
 * or outlives what they say.
 */
function ConnectStep() {
  return (
    <section className="setup-guide-step" aria-labelledby="setup-guide-connect-title">
      <h3 className="setup-guide-title visually-hidden" id="setup-guide-connect-title">
        Connect
      </h3>
      <LoadingMessage title="Waiting for the EA to connect…" hint="The chart appears as soon as the EA answers." />
      <ul className="setup-guide-checklist">
        {CONNECT_CHECKLIST.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A simple overlay that sits on top of the open settings content, or over the whole window when
 * standalone. It walks three steps — find MT5, install the EA, wait for the connection — and keeps
 * the install state across them, so going back never repeats the discovery.
 */
export function SetupGuideModal({
  onClose,
  onFinished,
  finishing,
  standalone,
}: {
  onClose: () => void;
  /** The setup completed: the exit animation announced by `finishing` has ended. */
  onFinished: () => void;
  /** The setup completed: the guide fades out slowly and only then goes. */
  finishing: boolean;
  /** No settings dialog below, so the guide owns the window instead of sitting inside it. */
  standalone?: boolean;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const { panelStyle, onHandlePointerDown } = useDraggablePanel(dialog);
  const { exiting: closing, startExit } = useExitAnimation(backdrop);
  const setupGuideStep = useSetupGuideStep();
  const { showSetupGuideStep } = useAppSettingsActions();
  const previousStep = PREVIOUS_STEP[setupGuideStep];
  const goBack = useCallback(() => {
    if (previousStep !== undefined) {
      showSetupGuideStep(previousStep);
    }
  }, [previousStep, showSetupGuideStep]);
  const showInstallStep = useCallback(() => showSetupGuideStep(SetupGuideStep.Install), [showSetupGuideStep]);
  const finishInstall = useCallback(() => showSetupGuideStep(SetupGuideStep.Connect), [showSetupGuideStep]);
  const install = useInstallToMt5(finishInstall);
  const requestClose = useCallback(() => startExit(onClose), [onClose, startExit]);
  // A completed setup takes the same exit route as a manual close, only slower and without asking
  // the store for it: the store unmounts the guide once this fade's `animationend` arrives.
  useEffect(() => {
    if (finishing) {
      startExit(onFinished);
    }
  }, [finishing, onFinished, startExit]);
  const backdropClassName = `setup-guide-backdrop${standalone ? ' setup-guide-backdrop-standalone' : ''}${
    closing ? ' is-closing' : ''
  }${finishing ? ' is-finishing' : ''}`;
  // The dismissal Escape runs, under the same guard: an open popup owns the press too.
  const backdropDismiss = useBackdropDismiss(requestClose, popupOwnsKeyboard);

  // Re-runs with `requestClose`, as the combined focus and Escape effect did before it was split.
  useEffect(() => {
    dialog.current?.focus();
  }, [requestClose]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !popupOwnsKeyboard()) {
        event.preventDefault();
        event.stopImmediatePropagation();
        requestClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [requestClose]);

  return (
    <div ref={backdrop} className={backdropClassName} role="presentation" {...backdropDismiss}>
      <div
        ref={dialog}
        className="setup-guide"
        style={panelStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-guide-title"
        data-setup-guide
        tabIndex={-1}
      >
        <div className="setup-guide-header" onPointerDown={onHandlePointerDown}>
          <h2 id="setup-guide-title">Set up the MT5 bridge</h2>
          <button type="button" className="setup-guide-close" onClick={requestClose} aria-label="Close setup guide">
            <GuideCloseIcon />
          </button>
        </div>

        <div className="setup-guide-body">
          <div className="setup-guide-progress-row">
            <StepIndicator current={setupGuideStep} />
            {previousStep !== undefined && (
              <button type="button" className="setup-guide-secondary setup-guide-back" onClick={goBack}>
                Back
              </button>
            )}
          </div>
          {setupGuideStep === SetupGuideStep.Find && <FindMt5Step view={install} onNext={showInstallStep} />}
          {setupGuideStep === SetupGuideStep.Install && <InstallStep view={install} />}
          {setupGuideStep === SetupGuideStep.Connect && <ConnectStep />}
        </div>
      </div>
    </div>
  );
}
