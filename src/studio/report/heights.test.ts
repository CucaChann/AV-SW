import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { resolveProduct } from "../catalog/resolve";
import { HANGING_BAR } from "../catalog/testing/lines";
import { cablesOf } from "../model/hanging";
import { addFixtures, defaultChoice } from "../model/operations";
import { placeFixtureAt } from "../model/placement";
import { TEMPLATES } from "../model/templates";
import type { Fixture, Vec3 } from "../model/types";
import { closestStem, hangingLength, lineMountingText, mountingText } from "./heights";

const catalog = studioCatalog();
const empty = TEMPLATES.find(({ id }) => id === "empty")!.build(catalog);
const { room } = empty;

const text = (familyId: string, place: Pick<Fixture, "mount" | "position" | "normal"> & { drop?: number }) => {
  const { document } = addFixtures({ ...empty, fixtures: [] }, [{ product: defaultChoice(catalog.get(familyId)!), ...place }]);
  const [fixture] = document.fixtures;
  return mountingText({ fixture, product: resolveProduct(catalog, fixture.product, []) }, room, "metric");
};

describe("where a light sits", () => {
  const { height, depth } = room;

  it("gives the height of a pendant and the length of its cable", () => {
    // 0.24 m of cylinder below 0.6 m of cable; the light is counted from 5 mm below it.
    const at = { mount: "pendant", position: [0, 2.7, 0], normal: [0, -1, 0], drop: 0.845 } as const;
    expect(text("generic-pendant-cylinder", { ...at, position: [...at.position], normal: [...at.normal] })).toBe("Hangs on 600 mm of cable, lower edge 1.86 m above the floor");
  });

  it("gives the cable of a line of light, or the shortest and the longest under a ceiling that isn't level", () => {
    const product = { family: HANGING_BAR, option: HANGING_BAR.options[0] };
    const line = (from: number, to: number, place = room) => {
      const ends = { start: [from, 1.2, 0] as Vec3, end: [to, 1.2, 0] as Vec3 };
      return lineMountingText({ ...ends, product, cables: cablesOf(place, ends, product) }, "metric");
    };
    // 51 mm of body above the lens, and 0.9 mm of rim below it.
    const cable = (ceiling: number) => `${((ceiling - 1.2 - 0.051) * 1).toFixed(2)} m`;
    expect(line(-0.6, 0.6)).toBe(`Hangs on ${cable(height)} of cable, lower edge 1.20 m above the floor`);
    const tray = { ...room, ceiling: { type: "tray", border: 0.6, rise: 0.2, trough: 0.14, lip: 0.07 } } as const;
    const lip = room.width / 2 - 0.6;
    expect(line(lip - 0.8, lip + 0.4, tray)).toBe(`Hangs on ${cable(height)} to ${cable(height + 0.2)} of cable, lower edge 1.20 m above the floor`);
  });

  it("starts on a stem that the maker sells, and knows the closest one when it is moved", () => {
    const family = catalog.families.find(({ options }) => options.some(({ stems }) => stems))!;
    const option = family.options.find(({ stems }) => stems)!;
    const product = { ...defaultChoice(family), optionId: option.id };
    const placed = placeFixtureAt(empty, family, option, product, { point: [0, height, 0], normal: [0, -1, 0] })!;
    const { document } = addFixtures({ ...empty, fixtures: [] }, [placed]);
    const hung = { fixture: document.fixtures[0], product: resolveProduct(catalog, product, []) };
    const { lengths } = option.stems!;
    expect(lengths.some((length) => Math.abs(length - hangingLength(hung)) < 0.001)).toBe(true);
    expect(closestStem(hung)).toBeNull();
    const lower = { ...hung, fixture: { ...hung.fixture, drop: hung.fixture.drop + 0.05 } };
    expect(closestStem(lower)).toBeCloseTo(hangingLength(hung));
  });

  it("gives the middle of what is on a wall or in it", () => {
    const wall = (y: number) => ({ mount: "wall" as const, position: [0.5, y, -depth / 2] as [number, number, number], normal: [0, 0, 1] as [number, number, number] });
    expect(text("generic-wall-cylinder", wall(1.6))).toBe("On the wall, middle 1.60 m above the floor");
    expect(text("generic-step", wall(0.3))).toBe("In the wall, middle 300 mm above the floor");
  });

  it("says where a lamp stands and what is in the floor or on the ceiling", () => {
    const up = (y: number) => ({ mount: "floor" as const, position: [0, y, 0] as [number, number, number], normal: [0, 1, 0] as [number, number, number] });
    expect(text("generic-floor-lamp", up(0))).toBe("Stands on the floor");
    expect(text("generic-table-lamp", up(0.75))).toBe("Stands 750 mm above the floor");
    expect(text("generic-in-ground", up(0))).toBe("In the floor");
    expect(text("generic-surface", { mount: "ceiling", position: [0, height, 0], normal: [0, -1, 0] })).toBe("On the ceiling");
  });
});
