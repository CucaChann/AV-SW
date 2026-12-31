/**
 * What the makers' sheets print, seen through the studio. Each test holds a
 * mistake somebody could order from: a number, a code or a dimming type that
 * belongs to another version.
 */
import { describe, expect, it } from "vitest";
import { bundledLibrary } from "../../library/load";
import { lightOutput } from "../../library/query";
import { defaultChoice } from "../model/operations";
import { resolveProduct } from "./resolve";
import type { LightOption } from "./types";
import { studioCatalog } from ".";

const library = bundledLibrary();
const catalog = studioCatalog();

const rowsOf = (familyId: string) => library.photometry.filter((row) => row.familyId === familyId);

/** A version as the schedule sees it, in the color temperature somebody chose. */
const chosen = (familyId: string, optionId: string, cctK = 3000) =>
  resolveProduct(catalog, { ...defaultChoice(catalog.get(familyId)!), optionId, cctK });

/** Every version of a line, all its light sources included. */
const versionsOf = (libraryId: string) => catalog.families.filter((light) => light.libraryId === libraryId).flatMap((light) => light.options);

const borrows = ({ assumptions = [] }: LightOption) => assumptions.some((note) => note.startsWith("The library has no output for this light source yet"));

describe("DMF", () => {
  const recessed = ["dmf-x-series-downlight", "dmf-x-series-adjustable", "dmf-m-series-downlight", "dmf-m-series-adjustable"];

  it("has the printed numbers of every module, warm dim and tunable white included", () => {
    for (const familyId of recessed) {
      expect(versionsOf(familyId).filter(borrows), familyId).toEqual([]);
      for (const row of rowsOf(familyId)) {
        expect(lightOutput(library, row).basis, row.id).toBe("printed");
        expect(row, row.id).toMatchObject({ cctK: 3000, cri: 93, centerBeamCd: expect.any(Number) });
      }
    }
    const numbers = (id: string) => {
      const row = library.photometry.find((item) => item.id === id)!;
      return [row.lumens, row.centerBeamCd, row.inputPowerW];
    };
    expect(numbers("dmf-x-dl-1000lm-spot-tunable-t2")).toEqual([991, 2422, 14.5]);
    expect(numbers("dmf-x-adj-750lm-flood-tunable-t1")).toEqual([546, 1148, 12.5]);
    expect(numbers("dmf-m-dl-1000lm-wide-flood-warm-dim")).toEqual([826, 848, 12.5]);
    expect(numbers("dmf-m-adj-750lm-flood-tunable-t2")).toEqual([876, 1224, 12.5]);
  });

  it("takes DALI-2 only in the modules that are made with it", () => {
    const dali = (familyId: string) =>
      new Set(
        catalog
          .get(familyId)!
          .options.filter((option) => chosen(familyId, option.id).family.controls.includes("dali"))
          .map((option) => option.label.split(" ").slice(0, 2).join(" ")),
      );
    expect(dali("dmf-x-series-downlight")).toEqual(new Set(["1250 lm"]));
    expect(dali("dmf-x-series-wall-wash")).toEqual(new Set(["1250 lm"]));
    expect(dali("dmf-x-series-adjustable")).toEqual(new Set(["1000 lm"]));
    expect(dali("dmf-m-series-downlight")).toEqual(new Set(["1250 lm"]));
    expect(dali("dmf-m-series-wall-wash")).toEqual(new Set(["1250 lm"]));
    expect(dali("dmf-m-series-adjustable")).toEqual(new Set(["1000 lm"]));
    for (const light of catalog.families.filter((item) => item.brand === "DMF" && item.colorMode === "tunable")) {
      expect(light.controls, light.id).toEqual(["dali"]);
    }
  });

  it("gives less light in 2400 K, and none where the sheet doesn't offer it", () => {
    expect(chosen("dmf-m-series-downlight", "dmf-m-dl-1000lm-flood", 2400).lumens).toBeCloseTo(939 * 0.8, 6);
    expect(chosen("dmf-x-series-adjustable", "dmf-x-adj-1000lm-flood", 2400).lumens).toBeCloseTo(978 * 0.9, 6);
    expect(chosen("dmf-x-series-wall-wash", "dmf-x-ww-1000lm-wide-flood", 2700).lumens).toBeCloseTo(918.6 * 0.93, 6);
    expect(chosen("dmf-x-series-adjustable", "dmf-x-adj-500lm-ultra-narrow-spot").family.cctOptions).toEqual([2700, 3000, 3500, 4000]);
    expect(chosen("dmf-m-series-downlight", "dmf-m-dl-1500lm-flood").family.cctOptions).toEqual([2700, 3000, 3500, 4000]);
  });

  it("never prints a module code as complete when the dimming letter is missing", () => {
    const complete = library.photometry.filter((row) => row.familyId.startsWith("dmf-") && row.orderCode);
    for (const row of complete) expect(row.orderCode, row.id).toMatch(/^XM[AD]\d{5}(NS|SP|FL|WF|LS)[OTD]$/);
    const { option } = chosen("dmf-m-series-adjustable", "dmf-m-adj-750lm-spot");
    expect([option.orderCode, option.packageCode]).toEqual([undefined, "DRD4M07930SP"]);
    for (const familyId of [...recessed, "dmf-x-series-wall-wash", "dmf-m-series-wall-wash"]) {
      expect(catalog.get(familyId)!.options[0].orderingNotes?.map((note) => note.text).join(), familyId).toMatch(/each has its own code.*D for DALI-2/);
    }
  });
});
