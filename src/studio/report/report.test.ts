import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { TEMPLATES } from "../model/templates";
import { buildScene } from "../scene/build";
import {
  checks,
  deviceSchedule,
  driverPlan,
  driverPlanTable,
  findingsTable,
  fixtureSchedule,
  fixtureScheduleTable,
  linearSchedule,
  linearScheduleTable,
  loadSummary,
  loadSummaryTable,
  studioReport,
} from "./index";

const catalog = createCatalog(GENERIC_FAMILIES);

/** Stops the reports from changing the design they read. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !ArrayBuffer.isView(value)) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

const rooms = TEMPLATES.map((template) => {
  const document = frozen(template.build(catalog));
  const scene = buildScene(document);
  return { document, scene, report: studioReport(document, scene, catalog) };
});

describe("the whole report of every starter room", () => {
  it("is the same as its parts", () => {
    for (const { document, scene, report } of rooms) {
      expect(report).toEqual({
        fixtures: fixtureSchedule(document, scene, catalog),
        linear: linearSchedule(document, scene, catalog),
        drivers: driverPlan(document, scene, catalog),
        loads: loadSummary(document, scene, catalog),
        devices: deviceSchedule(document),
        checks: checks(document, scene, catalog),
      });
    }
  });

  it("finds no problems, and points at lights that exist", () => {
    for (const { document, report } of rooms) {
      expect(report.checks.filter((finding) => finding.severity === "problem")).toEqual([]);
      const known = new Set([...document.fixtures, ...document.runs].map((item) => item.id));
      expect(report.checks.every(({ target }) => target !== null && known.has(target.id))).toBe(true);
      expect(new Set(report.checks.map((finding) => finding.id)).size).toBe(report.checks.length);
    }
  });

  it("accounts for every light", () => {
    for (const { document, report } of rooms) {
      const { fixtures, linear, drivers, loads } = report;
      const fixtureIds = fixtures.rows.flatMap((row) => row.fixtureIds);
      expect([...fixtureIds].sort()).toEqual(document.fixtures.map((fixture) => fixture.id).sort());
      const runIds = document.runs.map((run) => run.id).sort();
      expect(linear.rows.flatMap((row) => row.runIds).sort()).toEqual(runIds);
      expect(drivers.groups.flatMap((group) => group.runIds).sort()).toEqual(runIds);

      // The three reports that count watts have to agree.
      const runWatts = linear.rows.reduce((sum, row) => sum + (row.watts ?? 0) * row.quantity, 0);
      expect(fixtures.totalWatts).toBeCloseTo(loads.total.fixtureWatts, 6);
      expect(runWatts).toBeCloseTo(loads.total.runWatts, 6);
      expect(drivers.groups.reduce((sum, group) => sum + group.watts, 0)).toBeCloseTo(loads.total.runWatts, 6);
      expect(loads.zones.reduce((sum, zone) => sum + zone.watts, 0)).toBeCloseTo(loads.total.watts, 6);
      for (const row of linear.rows) {
        expect(row.roundedFeet).toBeGreaterThanOrEqual(row.feet - 1e-3);
        expect(row.roundedFeet).toBeLessThan(row.feet + 1);
      }
    }
  });

  it("prints complete tables without leftovers", () => {
    for (const { report } of rooms) {
      const all = [
        fixtureScheduleTable(report.fixtures),
        linearScheduleTable(report.linear),
        driverPlanTable(report.drivers),
        loadSummaryTable(report.loads),
        findingsTable(report.checks),
      ];
      for (const table of all) {
        const width = table.columns.length;
        expect(new Set(table.columns.map((column) => column.key)).size).toBe(width);
        expect(table.csv).toHaveLength(1 + table.rows.length + (table.total ? 1 : 0));
        for (const cells of [...table.rows, ...table.csv, table.total ?? table.csv[0]]) expect(cells).toHaveLength(width);
        const everything = [...table.rows.flat(), ...table.footnotes, ...table.sources, table.empty, ...(table.total ?? [])].join("\n");
        expect(everything).not.toMatch(/undefined|null|NaN|Infinity|\[object/);
        // House style: no exclamation marks, no long dashes, no doubled punctuation or spaces.
        expect(everything).not.toMatch(/!|\u2014|\u2013|\.\.|,,| {2}/);
      }
    }
  });
});
