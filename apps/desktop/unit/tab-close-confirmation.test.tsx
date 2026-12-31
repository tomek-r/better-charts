// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

/** The key the app keeps the ask-before-closing switch under. */
const STORAGE_KEY = 'better-charts.confirmTabClose.v1';
/** The name of the tab the question is asked about. */
const TAB_LABEL = 'EURUSD, M5';
/** The text of the dialog's checkbox. */
const DONT_ASK_LABEL = "Don't ask again";
/** The hint under the dialog's checkbox, naming the settings page that turns the question back on. */
const TURN_BACK_ON_HINT = 'You can turn this back on in App settings, under Tabs.';
/** The label of the dialog's button that closes the tab. */
const CLOSE_TAB_LABEL = 'Close tab';
/** The label of the dialog's button that keeps the tab open. */
const CANCEL_LABEL = 'Cancel';
/** The label of the switch in App settings. */
const SETTINGS_LABEL = 'Ask before closing a tab';
/** The hint under the switch in App settings. */
const SETTINGS_HINT = 'Shows a question before a chart tab closes. Applies at once.';

/** The module under test: loaded per case, so its module-level store starts on the storage seeded now. */
type TabCloseConfirmationModule = typeof import('../src/features/chart-tabs/tabCloseConfirmation');

/** Every stored value but an explicit boolean false: the question must stay on for each of them. */
const ASKING_STORED: readonly { readonly name: string; readonly raw: string }[] = [
  { name: 'the JSON string "no"', raw: '"no"' },
  { name: 'JSON null', raw: 'null' },
  { name: 'the number 0', raw: '0' },
  { name: 'malformed JSON', raw: 'not-json' },
];

/** What the question's two callbacks have been called with so far. */
interface DialogCalls {
  confirm: number;
  dismiss: number;
}

/** The question on screen, with the switch its own module graph holds now. */
interface RenderedQuestion {
  readonly calls: DialogCalls;
  readonly asksBeforeTabClose: () => boolean;
}

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The switch's module on a freshly evaluated store, reading the storage as it stands right now. */
function loadTabCloseConfirmation(): Promise<TabCloseConfirmationModule> {
  return import('../src/features/chart-tabs/tabCloseConfirmation');
}

/** The dialog's "Don't ask again" box. */
function dontAskAgainBox(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>('checkbox', { name: DONT_ASK_LABEL });
}

/** Renders the close question on fresh modules, recording which of its callbacks ran. */
async function renderCloseQuestion(): Promise<RenderedQuestion> {
  const { CloseTabDialog } = await import('../src/features/chart-tabs/CloseTabDialog');
  const { asksBeforeTabClose } = await loadTabCloseConfirmation();
  const calls: DialogCalls = { confirm: 0, dismiss: 0 };
  render(
    <CloseTabDialog
      label={TAB_LABEL}
      onConfirm={() => {
        calls.confirm += 1;
      }}
      onDismiss={() => {
        calls.dismiss += 1;
      }}
    />,
  );
  return { calls, asksBeforeTabClose };
}

/** Ends the dialog's exit animation at once, so a close lands within the click that started it. */
async function renderCloseQuestionWithInstantExit(): Promise<RenderedQuestion> {
  vi.stubGlobal('matchMedia', (): { readonly matches: boolean } => ({ matches: true }));
  return renderCloseQuestion();
}

/** The question on screen with its "Don't ask again" box already ticked. */
async function renderCloseQuestionWithDontAskAgainTicked(): Promise<RenderedQuestion> {
  const question = await renderCloseQuestionWithInstantExit();
  fireEvent.click(dontAskAgainBox());
  return question;
}

/** Clicks the dialog's button carrying the given accessible name. */
function clickDialogButton(label: string): void {
  fireEvent.click(screen.getByRole('button', { name: label }));
}

test('the question is asked when nothing is stored', async () => {
  const { asksBeforeTabClose } = await loadTabCloseConfirmation();

  expect(asksBeforeTabClose()).toBe(true);
});

for (const stored of ASKING_STORED) {
  test(`the question is asked when the storage holds ${stored.name}`, async () => {
    localStorage.setItem(STORAGE_KEY, stored.raw);
    const { asksBeforeTabClose } = await loadTabCloseConfirmation();

    expect(asksBeforeTabClose()).toBe(true);
  });
}

test('the question is not asked when the storage holds an explicit false', async () => {
  localStorage.setItem(STORAGE_KEY, 'false');
  const { asksBeforeTabClose } = await loadTabCloseConfirmation();

  expect(asksBeforeTabClose()).toBe(false);
});

test('the setter stores the answer under the app key and the hook follows every change', async () => {
  const { setAsksBeforeTabClose, useAsksBeforeTabClose } = await loadTabCloseConfirmation();
  const { result } = renderHook(() => useAsksBeforeTabClose());

  expect(result.current).toBe(true);

  act(() => {
    setAsksBeforeTabClose(false);
  });
  expect(result.current).toBe(false);
  expect(localStorage.getItem(STORAGE_KEY)).toBe('false');

  act(() => {
    setAsksBeforeTabClose(true);
  });
  expect(result.current).toBe(true);
  expect(localStorage.getItem(STORAGE_KEY)).toBe('true');
});

test('the question names the tab, what is kept and where the switch is turned back on', async () => {
  await renderCloseQuestion();

  const panel = screen.getByRole('dialog');
  const box = dontAskAgainBox();
  const hint = screen.getByText(TURN_BACK_ON_HINT);

  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Close tab');
  expect(panel.textContent).toContain(TAB_LABEL);
  expect(panel.textContent).toContain('will close.');
  expect(panel.textContent).toContain('Its drawings and chart settings are kept');
  expect(panel.textContent).toContain("The tab's layout is not kept.");
  // The choice and its hint are the App settings controls, so they read as the setting they are.
  expect(box.closest('label')?.className).toBe('settings-checkbox');
  expect(hint.className).toBe('settings-hint');
  expect(box.checked).toBe(false);
  expect(screen.getByRole('button', { name: 'Close tab' }).textContent).toBe('Close tab');
});

test('confirming without the box closes the tab and leaves the question on', async () => {
  const { calls, asksBeforeTabClose } = await renderCloseQuestionWithInstantExit();

  clickDialogButton(CLOSE_TAB_LABEL);

  expect(calls.confirm).toBe(1);
  expect(asksBeforeTabClose()).toBe(true);
  expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
});

test('confirming with the box ticked turns the question off and closes the tab once', async () => {
  const { calls, asksBeforeTabClose } = await renderCloseQuestionWithDontAskAgainTicked();

  clickDialogButton(CLOSE_TAB_LABEL);

  expect(calls.confirm).toBe(1);
  expect(asksBeforeTabClose()).toBe(false);
  expect(localStorage.getItem(STORAGE_KEY)).toBe('false');
});

test('cancelling with the box ticked leaves the question on and closes no tab', async () => {
  const { calls, asksBeforeTabClose } = await renderCloseQuestionWithDontAskAgainTicked();

  clickDialogButton(CANCEL_LABEL);

  expect(calls.confirm).toBe(0);
  expect(calls.dismiss).toBe(1);
  expect(asksBeforeTabClose()).toBe(true);
  expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
});

test('the settings section shows the switch and turns the question back on', async () => {
  localStorage.setItem(STORAGE_KEY, 'false');
  const { ChartTabsSettingsSection } = await import('../src/features/settings/ChartTabsSettingsSection');
  const { asksBeforeTabClose } = await loadTabCloseConfirmation();
  render(<ChartTabsSettingsSection />);

  const box = screen.getByRole<HTMLInputElement>('checkbox', { name: SETTINGS_LABEL });

  expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Chart tabs');
  expect(screen.getByText(SETTINGS_HINT).className).toBe('settings-hint');
  expect(box.checked).toBe(false);

  fireEvent.click(box);

  expect(box.checked).toBe(true);
  expect(asksBeforeTabClose()).toBe(true);
  expect(localStorage.getItem(STORAGE_KEY)).toBe('true');
});
