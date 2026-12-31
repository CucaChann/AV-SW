import { describe, expect, it } from "vitest";
import { addFixtures, defaultChoice } from "../model/operations";
import { parseStudioDocument } from "../model/schema";
import { TEMPLATES } from "../model/templates";
import type { ProductChoice } from "../model/types";
import { fixtureSchedule } from "../report/fixtureSchedule";
import { buildScene } from "../scene/build";
import { switchFamily, withLamp, withoutLamp } from "../ui/productView";
import { sameChange, sameVersion } from "./colors";
import { studioCatalog } from "./index";
import { holdersFor, lampsFor, shownFinish, takesLamps } from "./lamps";
import { resolveProduct } from "./resolve";
import type { LightFamily } from "./types";

const catalog = studioCatalog();
const lamps = catalog.families.filter((family) => family.lamp);
const inLight = (family: LightFamily, optionId: string, familyId: string): ProductChoice => ({
  ...defaultChoice(family, family.options.find((option) => option.id === optionId)!),
  holder: { familyId, finish: "White" },
});
const emptyRoom = TEMPLATES.find(({ id }) => id === "empty")!.build(catalog);
const table = catalog.get("generic-table-lamp")!;
const [a20] = lampsFor(catalog, table.id);

describe("lamps in lights of other makers", () => {
  it("give their own light, color and order code, and take the look of what they are in", () => {
    expect(lamps.length).toBeGreaterThan(3);
    for (const family of lamps) {
      for (const option of family.options) {
        for (const holderId of holdersFor(option)) {
          const holder = catalog.get(holderId)!;
          const product = resolveProduct(catalog, inLight(family, option.id, holderId), []);
          expect(product.option, option.id).toMatchObject({ form: holder.options[0].form, orderCode: option.orderCode, citation: option.citation });
          expect([product.lumens, product.watts, product.family.id, product.family.controls], option.id).toEqual([option.lumens, option.watts, family.id, family.controls]);
          // Nobody measured the beam that comes out of a shade; a lamp with a beam keeps the one that was measured.
          const own = option.beamDeg !== undefined || option.measured !== undefined;
          expect(product.option.beamDeg, option.id).toBe(own ? option.beamDeg : holder.options[0].beamDeg);
          expect(product.option.assumptions?.join(" "), option.id).toMatch(own ? /isn't chosen yet/ : /Lumens are those of the bare lamp/);
        }
      }
    }
  });

  it("are in the usual light until someone picks one, and in that one if a file names something else", () => {
    for (const holder of [undefined, { familyId: "gone", finish: "" }, { familyId: "generic-downlight", finish: "" }]) {
      expect(resolveProduct(catalog, { ...defaultChoice(a20.family, a20.option), holder }, []).option.form).toBe("table-lamp");
    }
    expect(defaultChoice(a20.family, a20.option).holder?.familyId).toBe(table.id);
    expect(defaultChoice(table).holder).toBeUndefined();
  });

  it("are the same thing every time one asks, because lists compare them", () => {
    const choice = inLight(a20.family, a20.option.id, "generic-sconce");
    expect(resolveProduct(catalog, choice, []).option).toBe(resolveProduct(catalog, { ...choice }, []).option);
  });

  it("go in and out of a light that stands in the room", () => {
    const before = { ...defaultChoice(table), finish: table.finishes[1], cctK: 2700 };
    const lit = withLamp(before, table, a20);
    expect(lit).toMatchObject({ familyId: a20.family.id, optionId: a20.option.id, cctK: 2700, holder: { familyId: table.id, finish: before.finish } });
    expect(shownFinish(lit)).toBe(before.finish);
    const after = withoutLamp(lit, table);
    expect(after).toMatchObject({ familyId: table.id, finish: before.finish, cctK: 2700 });
    expect(after.holder).toBeUndefined();
    expect(takesLamps(table)).toBe(true);
    expect(takesLamps(catalog.get("generic-step")!)).toBe(false);
  });

  it("stay in their light when another lamp of the same line goes in", () => {
    const line = lamps.filter((family) => family.libraryId === a20.family.libraryId);
    const choice = inLight(a20.family, a20.option.id, "generic-sconce");
    for (const family of line) expect(switchFamily(choice, a20.family, family).holder).toEqual(choice.holder);
  });

  it("count as another light when they are in another light", () => {
    const one = inLight(a20.family, a20.option.id, "generic-sconce");
    const other = inLight(a20.family, a20.option.id, table.id);
    expect(sameVersion(one, other)).toBe(false);
    expect(sameVersion(one, { ...one, holder: { ...one.holder!, finish: "Bronze" } })).toBe(true);
    expect(sameChange(catalog, one, one, other).holder).toEqual(other.holder);
  });

  it("are what the schedule orders, with the light around them named as open", () => {
    const { document } = addFixtures(
      emptyRoom,
      [table.id, "generic-floor-lamp"].map((holderId, i) => ({ product: inLight(a20.family, a20.option.id, holderId), mount: "floor", position: [i, 0, 0], normal: [0, 1, 0] })),
    );
    const { rows } = fixtureSchedule(document, buildScene(document), catalog);
    expect(rows).toHaveLength(2);
    expect(rows.map(({ notes }) => notes.join(" "))).toEqual([
      expect.stringContaining("For a table lamp that isn't chosen yet"),
      expect.stringContaining("For a floor lamp that isn't chosen yet"),
    ]);
    for (const row of rows) expect(row).toMatchObject({ brand: a20.family.brand, orderCode: a20.option.orderCode ?? "", lumens: a20.option.lumens, watts: a20.option.watts });
  });

  it("come back from a file with the light they are in", () => {
    const document = addFixtures(emptyRoom, [{ product: inLight(a20.family, a20.option.id, table.id), mount: "floor", position: [0, 0, 0], normal: [0, 1, 0] }]).document;
    expect(parseStudioDocument(JSON.parse(JSON.stringify(document)))).toEqual(document);
  });
});
