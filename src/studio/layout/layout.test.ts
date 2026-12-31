import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog, type LightFamily, type LightOption } from "../catalog/types";
import { fixtureAxes } from "../light/assemble";
import { parseStudioDocument } from "../model/schema";
import { TEMPLATES } from "../model/templates";
import type { Element, StudioDocument, Vec3 } from "../model/types";
import { inches } from "../model/units";
import { beamTable, lambertTable } from "../photometry/distribution";
import { buildScene } from "../scene/build";
import { ceilingHeightAt } from "../scene/frames";
import { artLights, downlightGrid, wallWashRow } from "./assist";
import { autoLight } from "./autoLight";
import { beamWidth, spacingCriterion } from "./spacing";

const catalog = createCatalog(GENERIC_FAMILIES);
const template = (id: string): StudioDocument => TEMPLATES.find((item) => item.id === id)!.build(catalog);

/** An empty room in round metric sizes, so the expected numbers can be worked out by hand. */
function plainRoom(): StudioDocument {
  const document = template("empty");
  return {
    ...document,
    room: { ...document.room, width: 6, depth: 5, height: 2.75 },
    view: { ...document.view, workPlane: 0.76 },
  };
}

describe("spacing criterion", () => {
  /**
   * Beam angle and spacing criterion printed side by side on manufacturers'
   * photometric reports (Juno 2CPNC and MD1LG2, CSL ECO 3, Juno J6RLG4). Only the
   * beam angle goes in; the criterion has to come out.
   */
  it.each([
    [19.6, 0.34],
    [24.3, 0.42],
    [35.7, 0.58],
    [38.3, 0.64],
  ])("a %s degree beam gives the printed %s", (beamDeg, printed) => {
    expect(spacingCriterion(beamTable({ beamDeg }))).toBeCloseTo(printed, 1);
    expect(Math.abs(spacingCriterion(beamTable({ beamDeg })) / printed - 1)).toBeLessThan(0.08);
  });

  it("stays on the careful side for wide beams", () => {
    // Printed 0.80 at 44 degrees and 0.99 at 53; a smaller answer only means closer spacing.
    for (const [beamDeg, printed] of [[44, 0.8], [53, 0.99]]) {
      const value = spacingCriterion(beamTable({ beamDeg }));
      expect(value).toBeLessThanOrEqual(printed);
      expect(value).toBeGreaterThan(printed * 0.8);
    }
  });

  it("matches the textbook value for a diffuse source", () => {
    // I = cos: cos^4 = 1/4 at 45 degrees, so the middle of four allows sqrt(2); cos^4 = 1/2 gives 2 tan 32.8 = 1.29.
    expect(spacingCriterion(lambertTable())).toBeCloseTo(1.287, 1);
  });
});

it("works out how wide a beam lands", () => {
  expect(beamWidth(2, 40)).toBeCloseTo(1.456, 3);
});

describe("wall washers", () => {
  const { room } = plainRoom();

  it("stands 36 in off the wall, no wider apart than that, with half a space at the ends", () => {
    const { spots, setback, spacing } = wallWashRow(room, "north");
    expect(setback).toBeCloseTo(inches(36), 9);
    expect(spacing).toBeLessThanOrEqual(setback + 1e-9);
    // 6 m wall: seven at 0.857 m, the first 0.43 m from the corner.
    expect(spots).toHaveLength(7);
    expect(spots[0].position[0]).toBeCloseTo(-3 + 6 / 14, 6);
    for (const { position, heading } of spots) {
      expect(position[2]).toBeCloseTo(-room.depth / 2 + setback, 9);
      expect(heading).toBeCloseTo(0, 6);
    }
  });

  it("faces each wall and stays on the part asked for", () => {
    expect(wallWashRow(room, "east").spots[0].heading).toBeCloseTo(90, 6);
    expect(wallWashRow(room, "south").spots[0].heading).toBeCloseTo(180, 6);
    expect(wallWashRow(room, "west").spots[0].heading).toBeCloseTo(270, 6);
    const part = wallWashRow(room, "north", { from: 0, to: 1.5 });
    expect(part.spots.every((spot) => spot.position[0] > 0 && spot.position[0] < 1.5)).toBe(true);
  });
});

describe("lights for art", () => {
  const art = (params: Record<string, number>, elevation = 1): Element => ({
    id: "art", kind: "art", name: "Art", wall: "north", along: 0.4, x: 0, z: 0, rotation: 0, elevation, params, finishes: {},
  });

  it("aims at the middle of the piece at 30 degrees", () => {
    const document = plainRoom();
    const element = art({ width: 0.8, height: 1 });
    const { spots, distance } = artLights(document, element)!;
    expect(spots).toHaveLength(1);
    const [{ position, tilt, heading }] = spots;
    expect(tilt).toBeCloseTo(30, 4);
    // (2.75 - 1.5) x tan 30
    expect(position[2] + document.room.depth / 2).toBeCloseTo(1.25 * Math.tan(Math.PI / 6), 6);
    const { axis } = fixtureAxes({ normal: [0, -1, 0], tilt, heading });
    const target: Vec3 = [0.4, 1.5, -document.room.depth / 2];
    for (const i of [0, 1, 2]) expect(position[i] + axis[i] * distance).toBeCloseTo(target[i], 4);
  });

  it("crosses two beams on a wide piece", () => {
    const { spots } = artLights(plainRoom(), art({ width: 2.6, height: 1.1 }))!;
    expect(spots).toHaveLength(2);
    // The left light aims right of the middle and the other way round.
    const land = spots.map(({ position, tilt, heading }) => {
      const { axis } = fixtureAxes({ normal: [0, -1, 0], tilt, heading });
      const t = (-2.5 - position[2]) / axis[2];
      return position[0] + axis[0] * t;
    });
    expect(spots[0].position[0]).toBeLessThan(0.4);
    expect(land[0]).toBeGreaterThan(0.4);
    expect(land[1]).toBeLessThan(0.4);
  });

  it("keeps out of a cove trough", () => {
    const document = template("great-room");
    const { ceiling } = document.room;
    if (ceiling.type !== "tray") throw new Error("expected a tray ceiling");
    const element = document.elements.find((item) => item.kind === "art" && item.wall === "west")!;
    for (const { position } of artLights(document, element)!.spots) {
      const inset = document.room.width / 2 - Math.abs(position[0]);
      expect(inset <= ceiling.border - 0.119 || inset >= ceiling.border + ceiling.trough + 0.119).toBe(true);
      expect(position[1]).toBeCloseTo(ceilingHeightAt(document.room, position[0], position[2]), 9);
    }
  });
});

describe("downlight grid", () => {
  it("keeps to the spacing criterion and off the walls", () => {
    const document = plainRoom();
    const grid = downlightGrid(document, { criterion: 0.64 });
    expect(grid.widest).toBeCloseTo(0.64 * (2.75 - 0.76), 6);
    expect(Math.max(...grid.spacing)).toBeLessThanOrEqual(grid.widest * 1.1);
    for (const { position } of grid.spots) {
      expect(3 - Math.abs(position[0])).toBeGreaterThanOrEqual(inches(24) - 1e-9);
      expect(2.5 - Math.abs(position[2])).toBeGreaterThanOrEqual(inches(24) - 1e-9);
    }
    // Symmetric about the room.
    expect(grid.spots.reduce((sum, { position }) => sum + position[0], 0)).toBeCloseTo(0, 9);
  });

  it("follows a count someone asked for", () => {
    const grid = downlightGrid(plainRoom(), { criterion: 0.64, columns: 3, rows: 2 });
    expect(grid.spots).toHaveLength(6);
  });
});

describe("light this room", () => {
  it.each(TEMPLATES.map((item) => item.id))("gives %s a complete, valid layout", (id) => {
    const document = template(id);
    const result = autoLight(document, buildScene(document), catalog);
    expect(result.document.fixtures.length + result.document.runs.length).toBeGreaterThan(0);
    expect(result.document.scenes.map((scene) => scene.name)).toEqual(["Evening", "Entertain", "Bright", "Late night"]);
    const zones = new Set(result.document.zones.map((zone) => zone.id));
    for (const item of [...result.document.fixtures, ...result.document.runs]) expect(zones.has(item.zoneId)).toBe(true);
    // One dimmer, one kind of load.
    for (const zone of result.document.zones) {
      const products = [...result.document.fixtures, ...result.document.runs].filter((item) => item.zoneId === zone.id).map((item) => item.product.familyId);
      expect(new Set(products).size).toBe(1);
    }
    // Every scene, the darkest included, leaves some light on.
    for (const scene of result.document.scenes) expect(Math.max(...Object.values(scene.zones).map((zone) => zone.level))).toBeGreaterThan(0);
    expect(() => parseStudioDocument(JSON.parse(JSON.stringify(result.document)))).not.toThrow();
    expect(result.document.elements).toBe(document.elements);
  });

  it("uses the brand asked for and fits the beam to the art", () => {
    const real: LightFamily = {
      id: "acme-2", brand: "Acme", manufacturer: "Acme", name: "Two", description: "", group: "Recessed", colorMode: "static",
      cctOptions: [2700, 3000], maxTilt: 35, controls: ["0-10v"], finishes: ["White"], review: "proposed",
      options: [10, 20, 25, 40, 55].map((beamDeg) => ({ id: `b${beamDeg}`, label: `${beamDeg} degrees`, distribution: "spot", form: "adjustable", beamDeg, lumens: 800, watts: 10 })),
    };
    const document = template("gallery");
    const result = autoLight(document, buildScene(document), createCatalog([...GENERIC_FAMILIES, real]), { brands: { recessed: "Acme" } });
    const accents = result.document.zones.find((zone) => zone.name === "Accents")!;
    expect(accents.control).toBe("0-10v");
    const lights = result.document.fixtures.filter((item) => item.zoneId === accents.id);
    expect(lights.length).toBeGreaterThan(0);
    expect(lights.every((item) => item.product.familyId === "acme-2" && item.tilt <= 35)).toBe(true);
    expect(new Set(lights.map((item) => item.product.optionId))).not.toContain("b10");
  });

  it("says which light source it used when the brand doesn't make the one asked for", () => {
    const line = (id: string, colorMode: LightFamily["colorMode"], lumens: number): LightFamily => ({
      id, brand: "Acme", manufacturer: "Acme", name: id, description: "", group: "Recessed", colorMode,
      cctOptions: [3000], maxTilt: 35, controls: ["phase"], finishes: [], review: "proposed",
      options: [25, 40].map((beamDeg) => ({ id: `b${beamDeg}`, label: `${beamDeg} degrees`, distribution: "spot", form: "adjustable", beamDeg, lumens, watts: 10 })),
    });
    const document = template("gallery");
    const room = (color?: LightFamily["colorMode"]) =>
      autoLight(document, buildScene(document), createCatalog([...GENERIC_FAMILIES, line("white", "static", 1000), line("warm", "warm-dim", 800)]), { brands: { recessed: "Acme", color } });
    const { document: lit, notes } = room("tunable");
    expect(new Set(lit.fixtures.map((item) => item.product.familyId))).toEqual(new Set(["white"]));
    expect(notes.map((note) => note.text)).toContain("Acme: the library has no tunable white for accents and downlights, so static white is used");
    // Nothing to explain when it does, or when nobody asked.
    for (const color of ["warm-dim", undefined] as const) expect(room(color).notes.map((note) => note.text).join()).not.toMatch(/the library has no/);
  });

  it("puts a version on a zone it can dim on", () => {
    const real: LightFamily = {
      id: "acme-2", brand: "Acme", manufacturer: "Acme", name: "Two", description: "", group: "Recessed", colorMode: "static",
      cctOptions: [3000], maxTilt: 35, controls: ["phase", "0-10v", "dali"], finishes: [], review: "proposed",
      options: [{ id: "dali", label: "DALI article", distribution: "spot", form: "adjustable", beamDeg: 30, lumens: 800, watts: 10, controls: ["dali"] }],
    };
    const document = template("gallery");
    const { zones } = autoLight(document, buildScene(document), createCatalog([...GENERIC_FAMILIES, real]), { brands: { recessed: "Acme" } }).document;
    expect(zones.filter((zone) => ["Accents", "Downlights"].includes(zone.name)).map((zone) => zone.control)).toEqual(["dali", "dali"]);
  });

  it("only changes the beam for a version that dims the same way and comes in the same color", () => {
    const version = (id: string, change: Partial<LightOption>): LightOption => ({ id, label: id, distribution: "spot", form: "adjustable", beamDeg: 30, lumens: 800, watts: 10, ...change });
    const real: LightFamily = {
      id: "acme-3", brand: "Acme", manufacturer: "Acme", name: "Three", description: "", group: "Recessed", colorMode: "static",
      cctOptions: [2700, 3000], maxTilt: 35, controls: ["phase", "dali"], finishes: [], review: "proposed",
      options: [
        version("phase", { beamDeg: 25 }),
        // Every one of these covers some of the art here better.
        ...[15, 20, 35, 40, 45].map((beamDeg) => version(`dali${beamDeg}`, { beamDeg, controls: ["dali"] })),
        ...[16, 21, 34, 39, 44].map((beamDeg) => version(`warm${beamDeg}`, { beamDeg, unavailableCctK: [3000] })),
      ],
    };
    const document = template("gallery");
    const { fixtures, zones } = autoLight(document, buildScene(document), createCatalog([...GENERIC_FAMILIES, real]), { brands: { recessed: "Acme" } }).document;
    const accents = zones.find((zone) => zone.name === "Accents")!;
    expect(accents.control).toBe("phase");
    expect(new Set(fixtures.filter((item) => item.zoneId === accents.id).map((item) => item.product.optionId))).toEqual(new Set(["phase"]));
  });
});
