/** Schedules, power supplies, loads and checks for a design, as data and as tables. */
import type { Catalog } from "../catalog/types";
import type { StudioDocument } from "../model/types";
import type { SceneGeometry } from "../scene/types";
import { findChecks } from "./checks";
import { deviceSchedule, type DeviceSchedule } from "./deviceSchedule";
import { planDrivers, type DriverPlan } from "./driverPlan";
import type { Finding } from "./findings";
import { scheduleFixtures, type FixtureSchedule } from "./fixtureSchedule";
import { reportInput, type ReportOptions } from "./input";
import { scheduleRuns, type LinearSchedule } from "./linearSchedule";
import { summarizeLoads, type LoadSummary } from "./loadSummary";

export type StudioReport = {
  fixtures: FixtureSchedule;
  linear: LinearSchedule;
  drivers: DriverPlan;
  loads: LoadSummary;
  devices: DeviceSchedule;
  checks: Finding[];
};

/** Everything at once, from one pass over the design. Use this when more than one report is shown. */
export function studioReport(document: StudioDocument, scene: SceneGeometry, catalog: Catalog, options?: ReportOptions): StudioReport {
  const input = reportInput(document, scene, catalog, options);
  const drivers = planDrivers(input);
  return {
    fixtures: scheduleFixtures(input),
    linear: scheduleRuns(input, drivers),
    drivers,
    loads: summarizeLoads(input),
    devices: deviceSchedule(document),
    checks: findChecks(input, drivers),
  };
}

export { checks } from "./checks";
export { encodeCsv, type CsvCell } from "./csv";
export { deviceSchedule, type DeviceSchedule, type DeviceScheduleRow } from "./deviceSchedule";
export {
  driverPlan,
  type DriverGroup,
  type DriverLoad,
  type DriverOutput,
  type DriverPlan,
  type DriverStatus,
  type DriverSupply,
  type VoltageDrop,
} from "./driverPlan";
export type { Finding, Severity } from "./findings";
export { fixtureSchedule, type FixtureSchedule, type FixtureScheduleRow } from "./fixtureSchedule";
export { typeMark } from "./format";
export type { ReportOptions } from "./input";
export { citationText } from "./library";
export { hasLengthChoice, linearSchedule, type LinearSchedule, type LinearScheduleRow } from "./linearSchedule";
export { loadSummary, type Load, type LoadSummary, type ZoneLoad } from "./loadSummary";
export type { LengthMode, OrderableLength } from "./ordering";
export type { NumbersFrom } from "./product";
export {
  deviceScheduleTable,
  driverPlanTable,
  findingsTable,
  fixtureScheduleTable,
  linearScheduleTable,
  loadSummaryTable,
  toCsv,
  type ReportTable,
  type TableColumn,
} from "./tables";
