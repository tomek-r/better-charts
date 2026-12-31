import { expect, test, type Locator, type Page } from '@playwright/test';
import { CONNECTING_BRIDGE } from './helpers/bridgeStates';
import { chooseOption, escapeOpenList, expectOptionLabels } from './helpers/select';
import {
  DEFAULT_TERMINAL_PATH,
  PORTABLE_MQL5_PATH,
  STANDARD_MQL5_PATH,
  TWO_DATA_FOLDERS,
  cleanInstallReport,
  expectGuideOnStep,
  mt5Installation,
  mt5InstallRequests,
  mt5RestartRequests,
  openInstallStep,
  openSetupGuide,
  setupCompleteDialog,
  type Mt5InstallRequest,
} from './helpers/setupGuide';
import { gotoWithStub, pushBridgeStatus, type TauriStubOptions } from './helpers/tauriStub';

/** The two automatic presses, in the words their buttons show while idle. */
const INSTALL_ONLY_BUTTON = 'Install only';
const INSTALL_AND_RESTART_BUTTON = 'Install and restart MT5';

/** The target the stub's default installation resolves to, as both commands name it. */
const PORTABLE_TARGET: Mt5InstallRequest = { terminalPath: DEFAULT_TERMINAL_PATH, mql5Path: PORTABLE_MQL5_PATH };

/** The target both commands name once the user has picked the installation's user data folder. */
const USER_DATA_TARGET: Mt5InstallRequest = { terminalPath: DEFAULT_TERMINAL_PATH, mql5Path: STANDARD_MQL5_PATH };

/** The label the data-folder drop-down gives the installation's user data folder. */
const USER_DATA_FOLDER = 'MetaTrader 5 — user data folder';

/** A machine whose one installation offers two data folders, with an install that only updates files. */
const TWO_FOLDER_RESPONSES = {
  ...CONNECTING_BRIDGE,
  list_mt5_installations: [mt5Installation({ dataFolders: TWO_DATA_FOLDERS })],
  install_to_mt5: cleanInstallReport('updated'),
};

/** Picks the user data folder on the guide's first step, so an install has to name that path. */
async function pickUserDataFolder(guide: Locator): Promise<void> {
  await chooseOption(guide.getByLabel('MetaTrader 5 data folder'), USER_DATA_FOLDER);
}

/** Opens the guide on the two data folders, picks the user data folder and moves on to the Install step. */
async function openInstallStepWithUserDataFolder(
  page: Page,
  script: Pick<TauriStubOptions, 'failures' | 'installDelayMs' | 'restartDelayMs'> = {},
): Promise<Locator> {
  await gotoWithStub(page, { ...script, responses: TWO_FOLDER_RESPONSES });
  const guide = await openSetupGuide(page);
  await pickUserDataFolder(guide);
  await guide.getByRole('button', { name: 'Next' }).click();
  return guide;
}

/** Opens the guide on a stub with the given scripted answers, presses `button`, and returns the guide. */
async function pressInstall(
  page: Page,
  button: string,
  script: Pick<TauriStubOptions, 'responses' | 'failures' | 'installDelayMs' | 'restartDelayMs'>,
): Promise<Locator> {
  await gotoWithStub(page, {
    responses: { ...CONNECTING_BRIDGE, ...(script.responses ?? {}) },
    failures: script.failures,
    installDelayMs: script.installDelayMs,
    restartDelayMs: script.restartDelayMs,
  });
  const guide = await openInstallStep(page);
  await guide.getByRole('button', { name: button }).click();
  return guide;
}

/** Closes the guide from its own Close button and waits until it has gone. */
async function closeGuide(guide: Locator): Promise<void> {
  await guide.getByRole('button', { name: 'Close setup guide' }).click();
  await expect(guide).toBeHidden();
}

/** Opens the guide again from App settings: a run in flight or a failure leaves it where the user left it. */
async function openGuideFromSettings(page: Page, guide: Locator): Promise<Locator> {
  await page.getByRole('button', { name: 'Install in MetaTrader 5' }).click();
  await expect(guide).toBeVisible();
  return guide;
}

/** Closes the guide and opens it again from App settings, back on the Install step it left. */
async function reopenInstallStep(page: Page, guide: Locator): Promise<Locator> {
  await closeGuide(guide);
  await openGuideFromSettings(page, guide);
  await expectGuideOnStep(guide, 'Install');
  return guide;
}

/** Both install buttons wait: the pressed one names its step, and the other keeps its label. */
async function expectInstallButtonsBusy(guide: Locator, pressedLabel: string): Promise<void> {
  const buttons = guide.locator('.setup-guide-action');
  await expect(buttons.first()).toHaveText(pressedLabel);
  await expect(buttons.first()).toBeDisabled();
  await expect(buttons.nth(1)).toBeDisabled();
}

/** Both install buttons take a press again once a reopened Install step has settled its run. */
async function expectInstallButtonsIdle(guide: Locator): Promise<void> {
  await expect(guide.getByRole('button', { name: INSTALL_AND_RESTART_BUTTON })).toBeEnabled();
  await expect(guide.getByRole('button', { name: INSTALL_ONLY_BUTTON })).toBeEnabled();
}

/** A compile result with nothing left to fix. */
function cleanCompile() {
  return { errors: 0, warnings: 0, messages: [] };
}

/** An install report whose bridge EA compiled clean and whose history reader compiled as given. */
function reportWithHistoryReader(historyReaderCompiled: { errors: number; warnings: number; messages: string[] }) {
  return {
    files: [
      {
        file: 'expertAdvisor',
        path: '/mt5/drive_c/Program Files/MetaTrader 5/MQL5/Experts/Advisors/BetterChartsBridge.mq5',
        outcome: 'installed',
        compiled: cleanCompile(),
      },
      {
        file: 'historyReader',
        path: '/mt5/drive_c/Program Files/MetaTrader 5/MQL5/Experts/Advisors/BetterChartsHistoryReader.mq5',
        outcome: 'unchanged',
        compiled: historyReaderCompiled,
      },
    ],
  };
}

test('two data folders ask which one to install into, and Install only sends its path', async ({ page }) => {
  await gotoWithStub(page, { responses: TWO_FOLDER_RESPONSES });
  const guide = await openSetupGuide(page);

  // The options name the layout, never the folder path.
  const folder = guide.getByLabel('MetaTrader 5 data folder');
  await expect(folder).toHaveAttribute('aria-haspopup', 'listbox');
  await expectOptionLabels(folder, ['MetaTrader 5 — portable data folder', USER_DATA_FOLDER]);
  await pickUserDataFolder(guide);
  await guide.getByRole('button', { name: 'Next' }).click();
  await guide.getByRole('button', { name: INSTALL_ONLY_BUTTON }).click();

  await expectGuideOnStep(guide, 'Connect');
  expect(await mt5InstallRequests(page)).toEqual([
    { terminalPath: DEFAULT_TERMINAL_PATH, mql5Path: STANDARD_MQL5_PATH },
  ]);
  expect(await mt5RestartRequests(page)).toEqual([]);
});

test('Escape in the open data folder list closes only the list, not the guide', async ({ page }) => {
  await gotoWithStub(page, { responses: TWO_FOLDER_RESPONSES });
  const guide = await openSetupGuide(page);
  await escapeOpenList(guide.getByLabel('MetaTrader 5 data folder'));
  await expect(guide).toBeVisible();
});

test('a clean Install only moves on to the connection step', async ({ page }) => {
  await gotoWithStub(page, { responses: { ...CONNECTING_BRIDGE, install_to_mt5: cleanInstallReport('updated') } });
  const guide = await openInstallStep(page);

  await guide.getByRole('button', { name: INSTALL_ONLY_BUTTON }).click();

  await expectGuideOnStep(guide, 'Connect');
  await expect(guide.locator('.loading-message strong')).toHaveText('Waiting for the EA to connect…');
  await expect(guide.getByText('BetterChartsBridge is attached to a chart')).toBeVisible();
  await expect(guide.locator('.setup-guide-install-file')).toHaveCount(0);
  expect(await mt5RestartRequests(page)).toEqual([]);
});

test('a clean Install and restart moves on to Connect, and the connection finishes the setup', async ({ page }) => {
  await gotoWithStub(page, { responses: { ...CONNECTING_BRIDGE, install_to_mt5: cleanInstallReport('installed') } });
  const guide = await openInstallStep(page);

  await guide.getByRole('button', { name: INSTALL_AND_RESTART_BUTTON }).click();

  await expectGuideOnStep(guide, 'Connect');
  expect(await mt5InstallRequests(page)).toEqual([PORTABLE_TARGET]);
  expect(await mt5RestartRequests(page)).toEqual([PORTABLE_TARGET]);

  await pushBridgeStatus(page, { state: 'connected', message: 'Bridge connected.' });

  await expect(guide).toBeHidden();
  await expect(setupCompleteDialog(page)).toBeVisible();
});

test('a compile with a warning is not clean, so the restart button stops at the rows', async ({ page }) => {
  const guide = await pressInstall(page, INSTALL_AND_RESTART_BUTTON, {
    responses: { install_to_mt5: reportWithHistoryReader({ errors: 0, warnings: 1, messages: [] }) },
  });

  await expect(guide.locator('.setup-guide-install-file-compile')).toHaveText([
    'Compiled, 0 errors',
    '0 errors, 1 warning',
  ]);
  await expectGuideOnStep(guide, 'Install');
  expect(await mt5InstallRequests(page)).toEqual([PORTABLE_TARGET]);
  expect(await mt5RestartRequests(page)).toEqual([]);
});

test('a broken history reader reports its messages and never restarts MT5', async ({ page }) => {
  const readerMessage = "BetterChartsHistoryReader.mq5 (48,12) : error 123: 'OnTimer' - undeclared identifier";
  const guide = await pressInstall(page, INSTALL_AND_RESTART_BUTTON, {
    responses: { install_to_mt5: reportWithHistoryReader({ errors: 1, warnings: 2, messages: [readerMessage] }) },
  });

  await expect(guide.locator('.setup-guide-install-file-outcome')).toHaveText(['Installed', 'Already up to date']);
  await expect(guide.locator('.setup-guide-install-file-compile')).toHaveText([
    'Compiled, 0 errors',
    '1 error, 2 warnings',
  ]);
  await expect(guide.locator('.setup-guide-install-messages li')).toHaveText([readerMessage]);
  expect(await mt5RestartRequests(page)).toEqual([]);
});

test('a refused install shows the reason inline and never restarts MT5', async ({ page }) => {
  const refusal = 'An order is being sent to MT5; install after it settles.';
  const guide = await pressInstall(page, INSTALL_AND_RESTART_BUTTON, { failures: { install_to_mt5: refusal } });

  await expectGuideOnStep(guide, 'Install');
  await expect(guide.getByRole('alert')).toHaveText(refusal);
  await expect(guide.locator('.setup-guide-install-file')).toHaveCount(0);
  expect(await mt5RestartRequests(page)).toEqual([]);
});

test('a refused restart shows the reason and leaves no rows behind', async ({ page }) => {
  const refusal = 'Set the bridge token in App settings first.';
  const guide = await pressInstall(page, INSTALL_AND_RESTART_BUTTON, {
    responses: { install_to_mt5: cleanInstallReport('installed') },
    failures: { restart_mt5_with_ea: refusal },
  });

  await expect(guide.getByRole('alert')).toHaveText(refusal);
  await expect(guide.locator('.setup-guide-install-file')).toHaveCount(0);
  await expectGuideOnStep(guide, 'Install');
  expect(await mt5RestartRequests(page)).toEqual([PORTABLE_TARGET]);
});

test('both buttons wait out the install and the restart', async ({ page }) => {
  const guide = await openInstallStepWithUserDataFolder(page, { installDelayMs: 800, restartDelayMs: 800 });
  const installOnly = guide.getByRole('button', { name: INSTALL_ONLY_BUTTON });
  const installAndRestart = guide.getByRole('button', { name: INSTALL_AND_RESTART_BUTTON });

  await installAndRestart.click();

  // The pressed button names its step; the other keeps its label, and nothing else can be used.
  const installButtons = guide.locator('.setup-guide-action');
  await expect(installButtons.first()).toHaveText('Installing…');
  await expect(installButtons.nth(1)).toHaveText(INSTALL_ONLY_BUTTON);
  await expect(installButtons.first()).toBeDisabled();
  await expect(installOnly).toBeDisabled();
  await expect(installButtons.first()).toHaveText('Restarting MT5…');
  await expect(installButtons.first()).toBeDisabled();

  await expect.poll(async () => mt5RestartRequests(page)).toHaveLength(1);
  expect(await mt5RestartRequests(page)).toEqual([
    { terminalPath: DEFAULT_TERMINAL_PATH, mql5Path: STANDARD_MQL5_PATH },
  ]);
  // A clean restart hands the guide on to the connection step.
  await expectGuideOnStep(guide, 'Connect');
  await expect(setupCompleteDialog(page)).toHaveCount(0);
});

test('a run goes on when the guide closes and the reopened Install step shows it', async ({ page }) => {
  const guide = await pressInstall(page, INSTALL_AND_RESTART_BUTTON, { installDelayMs: 2500 });

  const reopened = await reopenInstallStep(page, guide);

  await expectInstallButtonsBusy(reopened, 'Installing…');
  expect(await mt5InstallRequests(page)).toEqual([PORTABLE_TARGET]);
  // The run the closed guide started is the one that goes on: one install, and then one restart.
  await expect.poll(async () => mt5RestartRequests(page)).toEqual([PORTABLE_TARGET]);
  expect(await mt5InstallRequests(page)).toEqual([PORTABLE_TARGET]);
});

test('a restart held open shows on the reopened Install step as Restarting MT5…', async ({ page }) => {
  const guide = await pressInstall(page, INSTALL_AND_RESTART_BUTTON, { restartDelayMs: 2500 });
  await expect.poll(async () => mt5RestartRequests(page)).toEqual([PORTABLE_TARGET]);

  const reopened = await reopenInstallStep(page, guide);

  await expectInstallButtonsBusy(reopened, 'Restarting MT5…');
});

test('a run refused while the guide is closed keeps its error on the reopened Install step', async ({ page }) => {
  const refusal = 'Set the bridge token in App settings first.';
  const guide = await pressInstall(page, INSTALL_AND_RESTART_BUTTON, {
    installDelayMs: 1000,
    failures: { restart_mt5_with_ea: refusal },
  });

  await closeGuide(guide);
  await expect.poll(async () => mt5RestartRequests(page)).toEqual([PORTABLE_TARGET]);
  const reopened = await openGuideFromSettings(page, guide);
  await expectGuideOnStep(reopened, 'Install');

  await expect(reopened.getByRole('alert')).toHaveText(refusal);
  await expectInstallButtonsIdle(reopened);
});

test('a compile error found while the guide is closed reopens on the Install step with its rows', async ({ page }) => {
  const installDelayMs = 1000;
  const readerMessage = "BetterChartsHistoryReader.mq5 (48,12) : error 123: 'OnTimer' - undeclared identifier";
  const guide = await pressInstall(page, INSTALL_AND_RESTART_BUTTON, {
    installDelayMs,
    responses: {
      install_to_mt5: reportWithHistoryReader({ errors: 1, warnings: 2, messages: [readerMessage] }),
    },
  });

  await closeGuide(guide);
  // The install finishes compiling its reader while the guide stays closed.
  await page.waitForTimeout(installDelayMs + 100);
  expect(await mt5InstallRequests(page)).toEqual([PORTABLE_TARGET]);

  const reopened = await openGuideFromSettings(page, guide);
  await expectGuideOnStep(reopened, 'Install');
  await expect(reopened.locator('.setup-guide-install-file')).toHaveCount(2);
  await expect(reopened.locator('.setup-guide-install-file').first()).toBeVisible();
  await expectInstallButtonsIdle(reopened);
});

test('a retry after reopening installs again into the folder the user chose', async ({ page }) => {
  const refusal = 'Set the bridge token in App settings first.';
  const guide = await openInstallStepWithUserDataFolder(page, {
    installDelayMs: 800,
    failures: { restart_mt5_with_ea: refusal },
  });

  await guide.getByRole('button', { name: INSTALL_AND_RESTART_BUTTON }).click();
  const reopened = await reopenInstallStep(page, guide);
  await expect(reopened.getByRole('alert')).toHaveText(refusal);
  await reopened.getByRole('button', { name: INSTALL_AND_RESTART_BUTTON }).click();

  await expect.poll(async () => mt5InstallRequests(page)).toEqual([USER_DATA_TARGET, USER_DATA_TARGET]);
});

test('a reopened guide with no run and no error starts at Find MetaTrader 5', async ({ page }) => {
  await gotoWithStub(page, { responses: CONNECTING_BRIDGE });
  const guide = await openInstallStep(page);

  await closeGuide(guide);
  const reopened = await openGuideFromSettings(page, guide);

  await expectGuideOnStep(reopened, 'Find MetaTrader 5');
});
