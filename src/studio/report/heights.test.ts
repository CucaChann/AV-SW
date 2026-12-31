import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { resolveProduct } from "../catalog/resolve";
import { addFixtures, defaultChoice } from "../model/operations";
import { TEMPLATES } from "../model/templates";
import type { Fixture } from "../model/types";
import { mountingText } from "./heights";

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
