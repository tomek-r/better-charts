/**
 * The rail group every forecasting and measuring tool belongs to, and the sections its flyout lists.
 * The group's id, its label and its section names are written once here, so every member names the
 * same group and registry order alone decides where each section sits in the menu.
 */

/** The group's id and label: its button carries the label and its flyout is named by it. */
export const FORECAST_MEASURE_RAIL_GROUP = {
  id: 'forecastMeasure',
  label: 'Forecasting and measuring tools',
} as const;

/** The sections of that group's flyout, in the order the registry puts their tools. */
export const FORECAST_MEASURE_SECTIONS = {
  forecasting: 'Forecasting',
  volumeBased: 'Volume-based',
  measurers: 'Measurers',
} as const;

/** One section of the forecasting and measuring group's flyout. */
export type ForecastMeasureSection = (typeof FORECAST_MEASURE_SECTIONS)[keyof typeof FORECAST_MEASURE_SECTIONS];

/** The rail group record of one member of the group, under the section its tool belongs to. */
export function forecastMeasureRailGroup(section: ForecastMeasureSection) {
  return {
    id: FORECAST_MEASURE_RAIL_GROUP.id,
    label: FORECAST_MEASURE_RAIL_GROUP.label,
    section,
  };
}
