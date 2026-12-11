/**
 * How a stored setting value is checked before it is read: the primitive kinds every reader accepts, and
 * the two colour shapes the bar style appearance guards on. Each guard only ever narrows an unknown value.
 */
import type { BarDirectionColors, ToggledColor } from '../engine/barStyle/barStyleAppearance';
import { isSettingRecord } from './settingValueReaders';

/** Whether a stored value is a boolean. */
export const isBooleanValue = (value: unknown): value is boolean => typeof value === 'boolean';

/** Whether a stored value is a number. */
export const isNumberValue = (value: unknown): value is number => typeof value === 'number';

/** Whether a stored value is a string. */
export const isStringValue = (value: unknown): value is string => typeof value === 'string';

/** Whether a stored value is a colour pair: both direction colours held as strings. */
export const isColorPairValue = (value: unknown): value is BarDirectionColors =>
  isSettingRecord(value) && typeof value.up === 'string' && typeof value.down === 'string';

/** Whether a stored value is a toggled colour: a visibility flag and its colour held as a string. */
export const isToggledColorValue = (value: unknown): value is ToggledColor =>
  isSettingRecord(value) && typeof value.visible === 'boolean' && typeof value.color === 'string';
