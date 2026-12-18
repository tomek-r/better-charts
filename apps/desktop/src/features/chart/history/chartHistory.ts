import { samePlainValue } from '../../../shared/samePlainValue';
import type { ChartSettings } from '../chartSettings/chartSettings';
import type { ChartDrawingRecord } from '../engine/drawings/drawingRecord';

export interface ChartHistoryState {
  readonly drawings: readonly ChartDrawingRecord[];
  readonly settings: ChartSettings;
}

export interface ChartHistorySteps {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

type StateListener = (steps: ChartHistorySteps) => void;

const NO_STEPS: ChartHistorySteps = { canUndo: false, canRedo: false };

function sameSteps(first: ChartHistorySteps, second: ChartHistorySteps): boolean {
  return first.canUndo === second.canUndo && first.canRedo === second.canRedo;
}

function recordKey(record: ChartDrawingRecord): string {
  return `${record.toolId}\u0000${record.id}`;
}

/**
 * One scope's editing history: the present state plus what can be undone and
 * what can be redone. Every kept state shares the unchanged drawings and
 * settings with the present, so a step only holds what it changed and the
 * history needs no limit.
 */
class ChartHistory {
  private present: ChartHistoryState;
  private readonly undoable: ChartHistoryState[] = [];
  private readonly redoable: ChartHistoryState[] = [];

  constructor(loaded: ChartHistoryState) {
    this.present = loaded;
  }

  matches(loaded: ChartHistoryState): boolean {
    return samePlainValue(this.present, loaded);
  }

  steps(): ChartHistorySteps {
    return { canUndo: this.undoable.length > 0, canRedo: this.redoable.length > 0 };
  }

  record(next: ChartHistoryState): void {
    if (samePlainValue(next, this.present)) {
      return;
    }
    this.undoable.push(this.present);
    this.redoable.length = 0;
    this.present = this.share(next);
  }

  settle(actual: ChartHistoryState): void {
    this.present = this.share(actual);
  }

  undo(): ChartHistoryState | null {
    return this.move(this.undoable, this.redoable);
  }

  redo(): ChartHistoryState | null {
    return this.move(this.redoable, this.undoable);
  }

  private move(from: ChartHistoryState[], to: ChartHistoryState[]): ChartHistoryState | null {
    const next = from.pop();
    if (next === undefined) {
      return null;
    }
    to.push(this.present);
    this.present = next;
    return this.present;
  }

  private share(next: ChartHistoryState): ChartHistoryState {
    return {
      drawings: this.shareDrawings(next.drawings),
      settings: this.shareSettings(next.settings),
    };
  }

  private shareDrawings(next: readonly ChartDrawingRecord[]): readonly ChartDrawingRecord[] {
    if (samePlainValue(next, this.present.drawings)) {
      return this.present.drawings;
    }
    const presentRecords = this.presentRecords();
    return next.map((record) => {
      const present = presentRecords.get(recordKey(record));
      if (present !== undefined && samePlainValue(present, record)) {
        return present;
      }
      return record;
    });
  }

  private shareSettings(next: ChartSettings): ChartSettings {
    if (samePlainValue(next, this.present.settings)) {
      return this.present.settings;
    }
    return next;
  }

  private presentRecords(): Map<string, ChartDrawingRecord> {
    const records = new Map<string, ChartDrawingRecord>();
    for (const record of this.present.drawings) {
      records.set(recordKey(record), record);
    }
    return records;
  }
}

/** Every history the chart opened, by scope key, and the one currently active. */
export class ChartHistories {
  private readonly histories = new Map<string, ChartHistory>();
  private readonly listeners = new Set<StateListener>();
  private activeKey: string | null = null;
  private cachedSteps: ChartHistorySteps = NO_STEPS;

  open(scopeKey: string, loaded: ChartHistoryState): void {
    const stored = this.histories.get(scopeKey);
    if (stored !== undefined && stored.matches(loaded)) {
      this.activate(scopeKey, stored);
      return;
    }
    const fresh = new ChartHistory(loaded);
    this.histories.set(scopeKey, fresh);
    this.activate(scopeKey, fresh);
  }

  close(): void {
    this.activeKey = null;
    this.publish(NO_STEPS);
  }

  record(next: ChartHistoryState): void {
    const history = this.active();
    if (history === null) {
      return;
    }
    history.record(next);
    this.publish(history.steps());
  }

  settle(actual: ChartHistoryState): void {
    const history = this.active();
    if (history === null) {
      return;
    }
    history.settle(actual);
  }

  undo(): ChartHistoryState | null {
    return this.move((history) => history.undo());
  }

  redo(): ChartHistoryState | null {
    return this.move((history) => history.redo());
  }

  steps(): ChartHistorySteps {
    return this.cachedSteps;
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private move(step: (history: ChartHistory) => ChartHistoryState | null): ChartHistoryState | null {
    const history = this.active();
    if (history === null) {
      return null;
    }
    const moved = step(history);
    this.publish(history.steps());
    return moved;
  }

  private active(): ChartHistory | null {
    if (this.activeKey === null) {
      return null;
    }
    return this.histories.get(this.activeKey) ?? null;
  }

  private activate(scopeKey: string, history: ChartHistory): void {
    this.activeKey = scopeKey;
    this.publish(history.steps());
  }

  private publish(steps: ChartHistorySteps): void {
    if (sameSteps(steps, this.cachedSteps)) {
      return;
    }
    this.cachedSteps = steps;
    // Copy first: a listener may unsubscribe while it runs.
    for (const listener of [...this.listeners]) {
      listener(steps);
    }
  }
}
