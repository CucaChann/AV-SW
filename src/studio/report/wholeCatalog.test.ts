import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { isLinear, type LightOption } from "../catalog/types";
import { defaultChoice } from "../model/operations";
import type { ControlType } from "../model/types";
import { driverPlanTable, findingsTable, fixtureScheduleTable, linearScheduleTable, studioReport, toCsv } from "./index";
import { sceneOf, TestRoom } from "./testRoom";

/**
 * One light of every version the app offers, each on a zone it can be dimmed on.
 * The product records will change; what a schedule promises about them won't.
 */
function everyVersion() {
  const catalog = studioCatalog();
  const room = new TestRoom();
  const zones = new Map<ControlType, string>();
  const zoneFor = (control: ControlType) => {
    const id = zones.get(control) ?? room.zone(control, control);
    zones.set(control, id);
    return id;
  };
  const versions = new Map<string, LightOption>();
  for (const family of catalog.families.filter(({ review }) => review !== "generic")) {
    for (const option of family.options) {
      const product = { ...defaultChoice(family), optionId: option.id };
      const zone = zoneFor((option.controls ?? family.controls)[0] ?? "phase");
      versions.set(isLinear(option) ? room.run(zone, product, 48) : room.fixture(zone, product, (versions.size % 90) / 10, 0), option);
    }
  }
  const report = studioReport(room.document, sceneOf(room.document), catalog);
  const rows = [
    ...report.fixtures.rows.map((row) => ({ ...row, ids: row.fixtureIds, version: row.option, code: row.orderCode })),
    ...report.linear.rows.map((row) => ({ ...row, ids: row.runIds, version: row.description, code: row.partNumber })),
  ];
  const lights = rows.flatMap((row) => row.ids.map((id) => ({ id, row, option: versions.get(id) as LightOption })));
  return { report, lights, count: versions.size };
}

const { report, lights, count } = everyVersion();

describe("a schedule with every version in the product library", () => {
  it("lists them all", () => {
    expect(count).toBeGreaterThan(500);
    expect(lights).toHaveLength(count);
  });

  it("prints a code only when it is a whole one", () => {
    for (const { row, option } of lights) {
      expect(row.code).toBe(option.orderCode ?? "");
      expect(["listed", "shared"].includes(row.ordering.code)).toBe(row.code !== "");
      if (option.packageCode) expect(row.version).toContain(`package ${option.packageCode}`);
    }
  });

  it("repeats every ordering note with its version, and every warning among the checks", () => {
    for (const { row, option } of lights) {
      for (const { text, warning = false } of option.orderingNotes ?? []) {
        expect(warning ? row.notes : row.ordering.remarks).toContain(text);
        const checked = report.checks.some(
          ({ title, detail, tags }) => title === "Read before ordering" && detail.includes(text) && row.tags.every((tag) => tags.includes(tag)),
        );
        expect(checked).toBe(warning);
      }
    }
  });

  it("has the power supply to buy for every fixture sold without it", () => {
    const listed = report.drivers.groups.flatMap(({ fixtureIds, needs }) => fixtureIds.map((id) => ({ id, needs })));
    const sold = lights.flatMap(({ id, option: { supply } }) => (supply ? [{ id, needs: supply.text }] : []));
    expect(sold.length).toBeGreaterThan(0);
    expect(listed).toHaveLength(sold.length);
    expect(listed).toEqual(expect.arrayContaining(sold));
  });

  it("prints without leftovers", () => {
    const { fixtures, linear, drivers, checks } = report;
    for (const table of [fixtureScheduleTable(fixtures), linearScheduleTable(linear), driverPlanTable(drivers), findingsTable(checks)]) {
      expect(toCsv(table)).not.toMatch(/undefined|null|NaN|Infinity|\[object|\.\./);
    }
  });
});
