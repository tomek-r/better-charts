import { createElement, useState, type ReactElement } from 'react';
import { DatePicker } from '../../src/shared/ui/datePicker/DatePicker';
import { DateTimePicker } from '../../src/shared/ui/datePicker/DateTimePicker';
import { TimePicker } from '../../src/shared/ui/datePicker/TimePicker';
import { mountHarnessElement } from './harnessMount';

/** The date field's id, which the harness's label points at, and the label that names it. */
const DATE_FIELD_ID = 'harness-day';
const DATE_FIELD_LABEL = 'Day';
/** The time field's id, which the harness's label points at, and the label that names it. */
const TIME_FIELD_ID = 'harness-time';
const TIME_FIELD_LABEL = 'Time';
/** The name a date-and-time pair's fields carry on their own: "Start date" and "Start time". */
const PAIR_LABEL = 'Start';

/** What a spec reads back from the page: every value a picker's owner was handed. */
interface ValueRecorder {
  __datePickerValues: string[];
}

/** A field's text held in state, so the page shows what its owner holds after each change. */
function useRecordedValue(initial: string): { value: string; onChange: (next: string) => void } {
  const [value, setValue] = useState(initial);
  const onChange = (next: string) => {
    (window as unknown as ValueRecorder).__datePickerValues.push(next);
    setValue(next);
  };
  return { value, onChange };
}

/** A picker under a visible label that names its field, so a spec can reach it by that label. */
function labelled(label: string, fieldId: string, picker: ReactElement): ReactElement {
  return createElement('div', null, createElement('label', { htmlFor: fieldId }, label), picker);
}

/** A labelled date field held in state. */
function DateHarness({ initial }: { initial: string }) {
  const field = useRecordedValue(initial);
  return labelled(
    DATE_FIELD_LABEL,
    DATE_FIELD_ID,
    createElement(DatePicker, { id: DATE_FIELD_ID, value: field.value, onChange: field.onChange }),
  );
}

/** A labelled time field held in state. */
function TimeHarness({ initial }: { initial: string }) {
  const field = useRecordedValue(initial);
  return labelled(
    TIME_FIELD_LABEL,
    TIME_FIELD_ID,
    createElement(TimePicker, { id: TIME_FIELD_ID, value: field.value, onChange: field.onChange }),
  );
}

/** A date-and-time field held in state, whose two fields the pair's label names. */
function DateTimeHarness({ initial }: { initial: string }) {
  const field = useRecordedValue(initial);
  return createElement(DateTimePicker, { ariaLabel: PAIR_LABEL, value: field.value, onChange: field.onChange });
}

/** Mounts a picker and clears what the page recorded, so a spec reads only this picker's values. */
function mountRecorded(picker: ReactElement): void {
  (window as unknown as ValueRecorder).__datePickerValues = [];
  mountHarnessElement(picker);
}

/** Mounts a date picker starting on `initial` and records the values its owner receives. */
export function mountDatePickerHarness(initial: string): void {
  mountRecorded(createElement(DateHarness, { initial }));
}

/** Mounts a time picker starting on `initial` and records the values its owner receives. */
export function mountTimePickerHarness(initial: string): void {
  mountRecorded(createElement(TimeHarness, { initial }));
}

/** Mounts a date-and-time picker starting on `initial` and records every value its owner receives. */
export function mountDateTimePickerHarness(initial: string): void {
  mountRecorded(createElement(DateTimeHarness, { initial }));
}
