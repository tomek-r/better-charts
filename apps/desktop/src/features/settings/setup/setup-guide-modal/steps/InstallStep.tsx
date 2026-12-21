import type { Mt5FileReport, Mt5InstallReport } from '../../../../../shared/bridge/types';
import type { InstallButton } from '../../../useAppSettings';
import { GuideError } from '../GuideError';
import { compileText, FILE_NAMES, INSTALLING_TEXT, OUTCOME_WORDS, RESTARTING_TEXT } from '../installation/installText';
import type { InstallToMt5View } from '../installation/useInstallToMt5';
import { ManualInstall } from '../ManualInstall';

/** The running button names its step; the idle one keeps its own label. */
function installButtonText(pressed: InstallButton | undefined): string {
  return pressed === 'install' ? INSTALLING_TEXT : 'Install only';
}

/** A restart press passes through two steps, so this button has two names to report. */
function restartButtonText(pressed: InstallButton | undefined, restarting: boolean): string {
  if (pressed !== 'installAndRestart') {
    return 'Install and restart MT5';
  }
  return restarting ? RESTARTING_TEXT : INSTALLING_TEXT;
}

/** One report entry: the file, what happened to it, and what MetaEditor said about it. */
function FileResultRow({ file }: { file: Mt5FileReport }) {
  return (
    <li className="setup-guide-install-file">
      <span className="setup-guide-install-file-name">{FILE_NAMES[file.file]}</span>
      <span className="setup-guide-install-file-outcome">{OUTCOME_WORDS[file.outcome]}</span>
      <span className="setup-guide-install-file-compile">{compileText(file.compiled)}</span>
      {file.compiled && file.compiled.messages.length > 0 && (
        <ul className="setup-guide-install-messages">
          {file.compiled.messages.map((message, index) => (
            <li key={`${file.file}-${index}`}>{message}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** One row per file, shown only when a diagnostic or an uncompiled file needs attention. */
function InstallResults({ report }: { report: Mt5InstallReport }) {
  return (
    <div className="setup-guide-install-results">
      <ul className="setup-guide-install-files">
        {report.files.map((file) => (
          <FileResultRow key={file.file} file={file} />
        ))}
      </ul>
    </div>
  );
}

/**
 * Step 2: the automatic install into the folder step 1 chose, with the manual route
 * folded away below it. A refusal and a report with something to fix stay here as
 * inline rows; a clean run hands the guide on to the connection step.
 */
export function InstallStep({ view }: { view: InstallToMt5View }) {
  const { selected, busy, pressed, restarting, error, results } = view;
  const installUnavailable = selected === undefined || busy;

  return (
    <section className="setup-guide-step" aria-labelledby="setup-guide-install-title">
      <h3 className="setup-guide-title visually-hidden" id="setup-guide-install-title">
        Install
      </h3>
      <p className="setup-guide-install-note">
        Installs both bundled MQL5 files into the chosen data folder and compiles them with MetaEditor.
      </p>
      <div className="setup-guide-install-actions">
        <button
          type="button"
          className="primary-button setup-guide-action"
          disabled={installUnavailable}
          onClick={() => void view.installAndRestart()}
        >
          {restartButtonText(pressed, restarting)}
        </button>
        <button
          type="button"
          className="setup-guide-action setup-guide-secondary"
          disabled={installUnavailable}
          onClick={() => void view.install()}
        >
          {installButtonText(pressed)}
        </button>
      </div>
      {error !== undefined && <GuideError message={error} />}
      {results !== undefined && <InstallResults report={results} />}
      <ManualInstall />
    </section>
  );
}
