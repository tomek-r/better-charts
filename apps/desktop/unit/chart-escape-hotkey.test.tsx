// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useChartWorkspaceHotkeyEffect } from '../src/features/chart/workspace/useChartWorkspaceEffects';
import type { ChartWorkspaceState } from '../src/features/chart/workspace/useChartWorkspace';

/** The workspace the hook needs: only its staged-draft ref, cast once here. */
function workspaceWithStagedDraft(stagedActiveRef: { current: boolean }): ChartWorkspaceState {
  return { stagedActiveRef } as unknown as ChartWorkspaceState;
}

/** Renders the Escape hotkey over a staged draft that is either present or empty. */
function mountHotkey(staged: boolean) {
  const stagedActiveRef = { current: staged };
  const unstageOrderDraft = vi.fn();
  const workspace = workspaceWithStagedDraft(stagedActiveRef);
  const view = renderHook(() => useChartWorkspaceHotkeyEffect(workspace, { unstageOrderDraft }));
  return { unstageOrderDraft, unmount: view.unmount };
}

function pressKey(target: EventTarget, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

function elementWithClass(className: string): HTMLElement {
  const element = document.createElement('div');
  element.className = className;
  document.body.append(element);
  return element;
}

function preventKeydown(target: EventTarget): void {
  target.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
}

interface EscapeCase {
  readonly name: string;
  readonly staged: boolean;
  readonly key: string;
  /** Where an earlier listener already prevents the keydown, if anywhere. */
  readonly preventedOn?: 'document' | 'target';
  readonly targetClass?: string;
  readonly unstagedTimes: number;
}

const ESCAPE_CASES: readonly EscapeCase[] = [
  {
    name: 'Escape with a staged draft unstages it once',
    staged: true,
    key: 'Escape',
    unstagedTimes: 1,
  },
  {
    name: 'Escape without a staged draft does nothing',
    staged: false,
    key: 'Escape',
    unstagedTimes: 0,
  },
  {
    name: 'another key leaves the staged draft alone',
    staged: true,
    key: 'Enter',
    unstagedTimes: 0,
  },
  {
    name: 'an Escape a document listener already prevented leaves the draft staged',
    staged: true,
    key: 'Escape',
    preventedOn: 'document',
    unstagedTimes: 0,
  },
  {
    name: 'a prevented Escape targeted at the chart host unstages the draft',
    staged: true,
    key: 'Escape',
    preventedOn: 'target',
    targetClass: 'chart-host',
    unstagedTimes: 1,
  },
  {
    name: 'a prevented Escape targeted at an element of another class leaves the draft staged',
    staged: true,
    key: 'Escape',
    preventedOn: 'target',
    targetClass: 'menu',
    unstagedTimes: 0,
  },
];

/** Presses the case's key and checks how often the draft gets unstaged. */
function runEscapeCase(escapeCase: EscapeCase): void {
  const rig = mountHotkey(escapeCase.staged);
  const target = escapeCase.targetClass === undefined ? document : elementWithClass(escapeCase.targetClass);
  if (escapeCase.preventedOn === 'document') {
    preventKeydown(document);
  }
  if (escapeCase.preventedOn === 'target') {
    preventKeydown(target);
  }

  pressKey(target, escapeCase.key);

  expect(rig.unstageOrderDraft).toHaveBeenCalledTimes(escapeCase.unstagedTimes);
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

for (const escapeCase of ESCAPE_CASES) {
  test(escapeCase.name, () => {
    runEscapeCase(escapeCase);
  });
}

test('after unmount the Escape hotkey does nothing', () => {
  const rig = mountHotkey(true);
  rig.unmount();

  pressKey(document, 'Escape');

  expect(rig.unstageOrderDraft).not.toHaveBeenCalled();
});
