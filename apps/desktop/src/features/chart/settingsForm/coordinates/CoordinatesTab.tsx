import type { ChartDrawingAnchor } from '../../engine/drawings/toolDrawings';
import { CoordinateField } from './CoordinateField';
import {
  anchorFieldNames,
  invalidCoordinateFields,
  type CoordinateFieldName,
  type CoordinateRowText,
  type TimeCoordinateMode,
} from './coordinateText';

/** What the Coordinates tab shows of a drawing's anchors and the one way to edit a field. */
export interface CoordinateEditing {
  readonly rows: readonly CoordinateRowText[];
  readonly onChange: (rowIndex: number, name: CoordinateFieldName, text: string) => void;
  /** The tool refused these anchors when the dialog last saved; editing a field clears it. */
  readonly rejected: boolean;
  /**
   * How the tool names its times: a UTC clock, or the whole slot of the loaded bars. Read off the tool's
   * rule and the bars the chart holds, so the rows say which fields they carry.
   */
  readonly timeCoordinate?: TimeCoordinateMode;
}

interface CoordinatesTabProps extends CoordinateEditing {
  readonly anchor: ChartDrawingAnchor;
}

interface CoordinateRowProps {
  /** The row's own name, `#1`, which prefixes every field's accessible label. */
  readonly rowLabel: string;
  /** What the row reads as: its name, and which fields it carries while the time is a bar slot. */
  readonly displayLabel: string;
  readonly anchor: ChartDrawingAnchor;
  readonly row: CoordinateRowText;
  readonly timeCoordinate?: TimeCoordinateMode;
  readonly onChange: (name: CoordinateFieldName, text: string) => void;
}

/**
 * What a bar-anchored row adds to its name: its time is the slot of the loaded bars, not a clock, so the
 * row says so rather than leaving the reader wondering where the date and time of day went.
 */
const BAR_ANCHOR_LABELS: Readonly<Record<ChartDrawingAnchor, string>> = {
  time: '(bar)',
  price: '(price)',
  timePrice: '(price, bar)',
};

/** The name a row shows: `#3`, then the fields it carries while the tool names its times on the bars. */
function rowDisplayLabel(
  index: number,
  anchor: ChartDrawingAnchor,
  timeCoordinate: TimeCoordinateMode | undefined,
): string {
  const name = `#${index + 1}`;
  return timeCoordinate === 'bar' ? `${name} ${BAR_ANCHOR_LABELS[anchor]}` : name;
}

/** One anchor: its label on the left and the fields its kind asks for on the right. */
function CoordinateRow({ rowLabel, displayLabel, anchor, row, timeCoordinate, onChange }: CoordinateRowProps) {
  const invalidNames = invalidCoordinateFields(row, anchor, timeCoordinate);
  return (
    <div className="drawing-settings-coordinate-row" role="group" aria-label={displayLabel}>
      <span className="drawing-settings-label">{displayLabel}</span>
      <div className="drawing-settings-coordinate-fields">
        {anchorFieldNames(anchor, timeCoordinate).map((name) => (
          <CoordinateField
            key={name}
            rowLabel={rowLabel}
            name={name}
            value={row[name] ?? ''}
            invalid={invalidNames.includes(name)}
            onChange={(text) => onChange(name, text)}
          />
        ))}
      </div>
    </div>
  );
}

/** The Coordinates tab: one row per stored anchor, labelled `#1`, `#2`, ... in paint order. */
export function CoordinatesTab({ anchor, rows, onChange, rejected, timeCoordinate }: CoordinatesTabProps) {
  return (
    <div className="drawing-settings-coordinate-list">
      {rows.map((row, index) => {
        const rowLabel = `#${index + 1}`;
        return (
          <CoordinateRow
            key={rowLabel}
            rowLabel={rowLabel}
            displayLabel={rowDisplayLabel(index, anchor, timeCoordinate)}
            anchor={anchor}
            row={row}
            timeCoordinate={timeCoordinate}
            onChange={(name, text) => onChange(index, name, text)}
          />
        );
      })}
      {rejected ? (
        <p className="drawing-settings-error" role="alert">
          These points don&apos;t make a valid drawing.
        </p>
      ) : null}
    </div>
  );
}
