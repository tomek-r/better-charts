import { useState } from 'react';
import type { ChartDrawingPoint } from '../../engine/drawings/drawingRecord';
import type { ChartDrawingPointRule } from '../../engine/drawings/toolDrawings';
import type { TimeModel } from '../../engine/bars/timeModel';
import type { CoordinateEditing } from './CoordinatesTab';
import {
  invalidCoordinateFields,
  pointToRowText,
  rowTextToPoint,
  sameRowTexts,
  type CoordinateRowText,
  type TimeCoordinateMode,
} from './coordinateText';

/** The anchors being edited in the dialog: the rows, whether each reads as a point, and what Ok would save. */
export interface CoordinateDraft extends CoordinateEditing {
  /** Whether every field of every row passes its own rule; always true for a tool with no anchors. */
  readonly valid: boolean;
  /** The edited anchors, or undefined while they read as the stored ones or are not yet valid. */
  changedPoints: () => ChartDrawingPoint[] | undefined;
  /** Shows that the tool refused the saved anchors, until the next edit. */
  reject: () => void;
}

const NO_ROWS: readonly CoordinateRowText[] = [];

/** Every anchor as a point, or undefined when one row does not name a point. */
function allPoints(
  rows: readonly CoordinateRowText[],
  rule: ChartDrawingPointRule,
  timeCoordinate: TimeCoordinateMode,
  timeModel: TimeModel | undefined,
): ChartDrawingPoint[] | undefined {
  const points: ChartDrawingPoint[] = [];
  for (const row of rows) {
    const point = rowTextToPoint(row, rule.anchor, timeCoordinate, timeModel);
    if (point === undefined) {
      return undefined;
    }
    points.push(point);
  }
  return points;
}

/**
 * The editable text of a drawing's anchors, read once when the dialog opens. A tool that declares no
 * anchor rule has no rows and nothing to save; a bar-anchored tool reads its times as slots of `timeModel`.
 */
export function useCoordinateDraft(
  storedPoints: readonly ChartDrawingPoint[],
  rule: ChartDrawingPointRule | undefined,
  timeModel?: TimeModel,
): CoordinateDraft {
  // A bar-anchored tool names its times as slots of the loaded bars, but only while there are bars to count
  // them from: a chart with no series still edits a clock, and a stored anchor always reads back.
  const effectiveMode: TimeCoordinateMode =
    rule?.timeCoordinate === 'bar' && timeModel !== undefined && timeModel.bars.length > 0 ? 'bar' : 'dateTime';
  const [storedRows] = useState(() =>
    rule === undefined ? NO_ROWS : storedPoints.map((point) => pointToRowText(point, effectiveMode, timeModel)),
  );
  const [rows, setRows] = useState(storedRows);
  const [rejected, setRejected] = useState(false);

  const onChange: CoordinateEditing['onChange'] = (rowIndex, name, text) => {
    setRows((current) => current.map((row, index) => (index === rowIndex ? { ...row, [name]: text } : row)));
    setRejected(false);
  };
  const reject = () => setRejected(true);

  if (rule === undefined) {
    return { rows, onChange, rejected, reject, valid: true, changedPoints: () => undefined };
  }
  return {
    rows,
    onChange,
    rejected,
    reject,
    timeCoordinate: effectiveMode,
    valid: rows.every((row) => invalidCoordinateFields(row, rule.anchor, effectiveMode).length === 0),
    changedPoints: () => (sameRowTexts(rows, storedRows) ? undefined : allPoints(rows, rule, effectiveMode, timeModel)),
  };
}
