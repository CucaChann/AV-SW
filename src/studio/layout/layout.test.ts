import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { chosenVersion } from "../catalog/resolve";
import { isPlasteredIn, type BrandChoice } from "../catalog/roles";
import { createCatalog, openingOf, type LightFamily, type LightOption } from "../catalog/types";
import { fixtureAxes } from "../light/assemble";
import { parseStudioDocument } from "../model/schema";
import { TEMPLATES } from "../model/templates";
import type { Element, StudioDocument, Vec3 } from "../model/types";
import { inches } from "../model/units";
import { beamTable, lambertTable } from "../photometry/distribution";
import { studioReport } from "../report";
import { buildScene } from "../scene/build";
import { dot } from "../light/lights";
import { ceilingHeightAt, elementFrame } from "../scene/frames";
import { artLights, downlightGrid, tiltRange, wallWashRow, type Spot } from "./assist";
import { autoLight } from "./autoLight";
import { beamFor, beamWidth, spacingCriterion } from "./spacing";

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

describe("the beam for general light", () => {
  const even = (beamDeg: number, mounting: number) => spacingCriterion(beamTable({ beamDeg })) * mounting;

  it.each([2, 2.2, 2.5])("is just wide enough %s m above the table", (mounting) => {
    const beamDeg = beamFor(1.68, mounting);
    expect(even(beamDeg, mounting)).toBeGreaterThanOrEqual(1.68);
    expect(even(beamDeg - 2, mounting)).toBeLessThan(1.68);
  });

  it("gets wider under a lower ceiling, within what general light comes in", () => {
    const beams = [0.8, 1.6, 2, 2.3, 2.6, 5].map((mounting) => beamFor(1.68, mounting));
    expect(beams).toEqual([...beams].sort((a, b) => b - a));
    expect([beams[0], beams[beams.length - 1]]).toEqual([60, 36]);
  });
});

describe("wall washers", () => {
  const document = plainRoom();
  const { room } = document;

  it("stands 36 in off the wall, no wider apart than that, with half a space at the ends", () => {
    const { spots, setback, spacing } = wallWashRow(document, "north");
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
    expect(wallWashRow(document, "east").spots[0].heading).toBeCloseTo(90, 6);
    expect(wallWashRow(document, "south").spots[0].heading).toBeCloseTo(180, 6);
    expect(wallWashRow(document, "west").spots[0].heading).toBeCloseTo(270, 6);
    const part = wallWashRow(document, "north", { from: 0, to: 1.5 });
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

  /** Where a light's beam meets the wall the piece hangs on, in metres right of and above the piece's middle. */
  const landing = (document: StudioDocument, element: Element, { position, tilt, heading }: Spot) => {
    const { origin, x, z } = elementFrame(document.room, element);
    const { axis } = fixtureAxes({ normal: [0, -1, 0], tilt, heading });
    const from = [0, 1, 2].map((k) => position[k] - origin[k]) as Vec3;
    const t = -dot(from, z) / dot(axis, z);
    return { right: dot(from, x) + dot(axis, x) * t, up: from[1] + axis[1] * t - element.params.height / 2 };
  };

  it("gives each light its own half of a wide piece when it can't tilt far enough to cross the beams", () => {
    const document = plainRoom();
    const wide = art({ width: 1.9, height: 1.3 });
    const crossed = artLights(document, wide, 45)!;
    expect(crossed.crossed).toBe(true);
    expect(crossed.spots.map((spot) => Math.sign(landing(document, wide, spot).right))).toEqual([1, -1]);
    const halves = artLights(document, wide, 30)!;
    expect(halves.crossed).toBe(false);
    for (const [i, spot] of halves.spots.entries()) {
      expect(spot.tilt).toBeCloseTo(30, 4);
      const { right, up } = landing(document, wide, spot);
      expect(up).toBeCloseTo(0, 4);
      expect(right * [-1, 1][i]).toBeCloseTo(1.9 * 0.28, 4);
    }
  });

  it.each([
    ["a flat ceiling", plainRoom().room.ceiling],
    ["a cove", { type: "tray", border: 0.6, rise: 0.25, trough: 0.16, lip: 0.06 }],
    ["a wide cove", { type: "tray", border: 0.9, rise: 0.3, trough: 0.2, lip: 0.06 }],
    ["a floating ceiling", { type: "floating", gap: 0.5, drop: 0.2 }],
  ] as const)("hits the middle with what the fixture can tilt, under %s", (_, ceiling) => {
    const document = plainRoom();
    document.room = { ...document.room, ceiling };
    for (const limit of [15, 20, 30, 35, 40, 90]) {
      for (const width of [0.5, 1.2, 1.9, 3]) {
        for (const wall of ["north", "west"] as const) {
          const element = { ...art({ width, height: 1.1 }), wall };
          for (const spot of artLights(document, element, limit)!.spots) {
            const { right, up } = landing(document, element, spot);
            expect(spot.tilt, `${width} m wide, ${limit} degrees`).toBeLessThanOrEqual(limit + 0.011);
            expect(Math.abs(up), `${width} m wide, ${limit} degrees`).toBeLessThan(0.01);
            expect(Math.abs(right)).toBeLessThan(width / 2);
          }
        }
      }
    }
  });

  it("stays in the room when the room is narrow and tall", () => {
    const document = plainRoom();
    for (const [width, height] of [[1.5, 4.5], [1.2, 5], [3, 7]]) {
      document.room = { ...document.room, width, height };
      const element: Element = { ...art({ width: 0.9, height: 1.2 }, 0.9), wall: "east" };
      for (const spot of artLights(document, element)!.spots) {
        expect(Math.abs(spot.position[0]), `${width} m wide, ${height} m high`).toBeLessThanOrEqual(width / 2 - 0.149);
        expect(landing(document, element, spot).up).toBeCloseTo(0, 4);
      }
    }
  });

  it("puts a light that can't tilt in front of the piece, facing it", () => {
    const { spots } = artLights(plainRoom(), art({ width: 0.8, height: 1 }), 0)!;
    expect(spots).toHaveLength(1);
    expect(spots[0]).toMatchObject({ tilt: 0, heading: 0 });
    expect(spots[0].position[2] + 2.5).toBeCloseTo(1.25 * Math.tan(Math.PI / 6), 6);
  });

  it("says how far the lights are really tilted", () => {
    expect(tiltRange([{ tilt: 29.9999 }, { tilt: 30.2 }])).toBe("30°");
    expect(tiltRange([{ tilt: 38.4 }, { tilt: 30 }, { tilt: 34 }])).toBe("30° to 38°");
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
    expect(Math.max(...grid.spacing)).toBeLessThanOrEqual(grid.widest + 1e-9);
    for (const { position } of grid.spots) {
      expect(3 - Math.abs(position[0])).toBeGreaterThanOrEqual(inches(24) - 1e-9);
      expect(2.5 - Math.abs(position[2])).toBeGreaterThanOrEqual(inches(24) - 1e-9);
    }
    // Symmetric about the room.
    expect(grid.spots.reduce((sum, { position }) => sum + position[0], 0)).toBeCloseTo(0, 9);
  });

  it("never goes over the spacing it promises, whatever the room and the beam", () => {
    const document = plainRoom();
    for (const height of [2.4, 2.75, 3.3, 4]) {
      for (const criterion of [0.34, 0.5, 0.64, 0.8, 1.2]) {
        for (let width = 1.8; width < 12; width += 0.07) {
          const { spots, columns, spacing, widest } = downlightGrid({ ...document, room: { ...document.room, width, height } }, { criterion });
          expect(spacing[0], `${width} m wide, ${height} m high, ${criterion}`).toBeLessThanOrEqual(widest + 1e-9);
          // What is left over goes to the walls, and stays small.
          const beside = width / 2 - Math.max(...spots.map(({ position }) => Math.abs(position[0])));
          expect(beside).toBeGreaterThanOrEqual(columns === 1 ? 0.5 * width - 1e-9 : inches(24) - 1e-9);
          expect(beside, `${width} m wide, ${height} m high, ${criterion}`).toBeLessThanOrEqual(Math.max(inches(24), widest * 0.7) + 1e-9);
        }
      }
    }
  });

  it("follows a count someone asked for", () => {
    const grid = downlightGrid(plainRoom(), { criterion: 0.64, columns: 3, rows: 2 });
    expect(grid.spots).toHaveLength(6);
    // Spread over the whole room, even where that is too far apart for this beam.
    expect(grid.spacing).toEqual([2, 2.5]);
  });
});

describe("what is in the ceiling already", () => {
  const device = (kind: string, x: number, z: number, change: Partial<Element> = {}): Element => ({
    id: `${kind}-${x}-${z}`, kind, name: kind, wall: null, ceiling: true, along: 0, x, z, rotation: 0, elevation: 0, params: {}, finishes: {}, ...change,
  });
  const roomWith = (...elements: Element[]): StudioDocument => ({ ...plainRoom(), elements });
  const at = (spots: Spot[]) => spots.map(({ position: [x, , z] }) => [x, z]);
  const grid = (document: StudioDocument, reach?: number) => downlightGrid(document, { criterion: 0.64, columns: 3, rows: 2, reach }).spots;
  const plain = at(grid(roomWith()));

  it("has lights next to a detector, still in line with the others", () => {
    const spots = at(grid(roomWith(device("smoke-detector", 0, 1.25))));
    // 4 1/2 in across, a 4 in trim, and 2 in between them.
    const aside = spots[4][0];
    expect(aside).toBeGreaterThanOrEqual(inches(2.25) + 0.065 + 0.05);
    expect(aside).toBeLessThan(inches(2.25) + 0.065 + 0.05 + inches(1));
    expect(spots).toEqual(plain.map(([x, z], i) => [i === 4 ? aside : x, z]));
    // A small trim stays closer to its place, and nothing moves for a detector between the lights.
    expect(at(grid(roomWith(device("smoke-detector", 0, 1.25)), 0.03))[4][0]).toBeLessThan(aside);
    expect(at(grid(roomWith(device("smoke-detector", 1, 0))))).toEqual(plain);
  });

  it("moves the whole row off a long air slot", () => {
    const slot = device("air-diffuser", -2, -1.25, { params: { length: 1.8, slots: 2 } });
    const spots = at(grid(roomWith(slot)));
    expect(spots.slice(3)).toEqual(plain.slice(3));
    const [[, z]] = spots;
    expect(Math.abs(z + 1.25)).toBeGreaterThan(0.12);
    expect(Math.abs(z + 1.25)).toBeLessThan(0.25);
    expect(spots.slice(0, 3)).toEqual(plain.slice(0, 3).map(([x]) => [x, z]));
  });

  it("keeps the line down a hall straight", () => {
    const document = roomWith(device("speaker-ceiling", 0, 0));
    document.room = { ...document.room, width: 1.4, depth: 6 };
    const spots = at(downlightGrid(document, { criterion: 0.64 }).spots);
    expect(spots.length).toBeGreaterThan(3);
    for (const [x] of spots) expect(x).toBeCloseTo(0, 9);
  });

  it("leaves a light out that has no place beside it", () => {
    const document = roomWith(device("air-return-ceiling", 0, 0, { params: { width: 0.7, depth: 0.7 } }));
    document.room = { ...document.room, width: 1.3, depth: 1.3 };
    expect(downlightGrid({ ...document, elements: [] }, { criterion: 0.64 }).spots).toHaveLength(1);
    expect(downlightGrid(document, { criterion: 0.64 }).spots).toEqual([]);
  });

  it("gives way in a row of wall washers, and in front of art", () => {
    const washers = wallWashRow(roomWith(), "north").spots;
    const [x, , z] = washers[3].position;
    const row = wallWashRow(roomWith(device("sprinkler", x, z)), "north").spots;
    expect(at(row).filter((_, i) => i !== 3)).toEqual(at(washers).filter((_, i) => i !== 3));
    expect(row[3].position[2]).toBeCloseTo(z, 9);
    expect(Math.abs(row[3].position[0] - x)).toBeGreaterThan(0.15);

    const art: Element = { id: "art", kind: "art", name: "Art", wall: "north", along: 0.4, x: 0, z: 0, rotation: 0, elevation: 1, params: { width: 0.8, height: 1 }, finishes: {} };
    const [light] = artLights(roomWith(art), art)!.spots;
    const document = roomWith(art, device("smoke-detector", light.position[0], light.position[2]));
    const [beside] = artLights(document, art)!.spots;
    expect(Math.hypot(beside.position[0] - light.position[0], beside.position[2] - light.position[2])).toBeGreaterThan(0.17);
    // It turned to the piece again.
    const { axis } = fixtureAxes({ normal: [0, -1, 0], tilt: beside.tilt, heading: beside.heading });
    const t = (-2.5 - beside.position[2]) / axis[2];
    expect(beside.position[0] + axis[0] * t).toBeCloseTo(0.4, 4);
    expect(beside.position[1] + axis[1] * t).toBeCloseTo(1.5, 4);
  });

  it("has no light over a closet that leaves only its top to be lit", () => {
    const lights = (height: number) => {
      const closet: Element = { id: "closet", kind: "closet", name: "Closet", wall: "north", along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params: { width: 2.3, height, depth: 0.6 }, finishes: {} };
      const document = roomWith(closet);
      document.room = { ...document.room, width: 2.4, depth: 0.7 };
      return downlightGrid(document, { criterion: 0.64 }).spots.length;
    };
    expect(lights(2.4)).toBe(0);
    expect(lights(1.9)).toBeGreaterThan(0);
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
    // The note counts what is there, not the grid that was wanted.
    const downlights = result.document.zones.find((zone) => zone.name === "Downlights")!;
    const count = result.document.fixtures.filter((item) => item.zoneId === downlights.id).length;
    expect(result.notes.map(({ text }) => text).join("; ")).toMatch(new RegExp(`Downlights: ${count} in a \\d by \\d grid`));
    // Every scene, the darkest included, leaves some light on.
    for (const scene of result.document.scenes) expect(Math.max(...Object.values(scene.zones).map((zone) => zone.level))).toBeGreaterThan(0);
    expect(() => parseStudioDocument(JSON.parse(JSON.stringify(result.document)))).not.toThrow();
    expect(result.document.elements).toBe(document.elements);
  });

  it("says how the art is really lit", () => {
    const said = (brand: string) => {
      const document = template("kitchen");
      const aiming: LightFamily = {
        id: "acme-3", brand: "Acme", manufacturer: "Acme", name: "Three", description: "", group: "Recessed", colorMode: "static",
        cctOptions: [2700], maxTilt: 30, controls: ["0-10v"], finishes: ["White"], review: "proposed",
        options: [{ id: "a", label: "40 degrees", distribution: "spot", form: "adjustable", beamDeg: 40, lumens: 800, watts: 10 }],
      };
      const result = autoLight(document, buildScene(document), createCatalog([...GENERIC_FAMILIES, aiming]), { brands: { recessed: brand } });
      const zone = result.document.zones.find(({ name }) => name === "Accents")!.id;
      return { notes: result.notes.map(({ text }) => text), tilts: result.document.fixtures.filter(({ zoneId }) => zoneId === zone).map(({ tilt }) => Math.round(tilt)) };
    };
    const generic = said("");
    expect(generic.tilts).toEqual([39, 39]);
    expect(generic.notes).toContain("Accents: 1 piece of art lit at 39° from straight down");
    expect(generic.notes).toContain("1 wide piece gets two lights with crossed beams");
    const limited = said("Acme");
    expect(limited.tilts).toEqual([30, 30]);
    expect(limited.notes).toContain("Accents: 1 piece of art lit at 30° from straight down");
    expect(limited.notes).toContain("1 wide piece gets two lights, one for each half. Crossed beams would need more tilt");
    expect(limited.notes.join()).not.toContain("with crossed beams");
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

describe("light this room with what the makers sell", () => {
  const full = studioCatalog();
  const lit = (id: string, brands: BrandChoice, library = full) => {
    const empty = template(id);
    const scene = buildScene(empty);
    const { document, notes } = autoLight(empty, scene, library, { brands });
    const edges = new Map(scene.slots.map((slot) => [slot.id, slot]));
    return {
      document,
      notes: notes.map(({ text }) => text),
      lights: document.fixtures.map((light) => chosenVersion(library, light.product)!),
      strips: document.runs.map(({ slotId, product }) => ({ ...edges.get(slotId!)!, product, ...chosenVersion(library, product)! })),
    };
  };

  it("puts nothing on cabinets and shelves that has to be plastered into drywall", () => {
    const brands = { recessed: "DMF", linear: "PureEdge Lighting" };
    const onCabinets = ({ strips }: ReturnType<typeof lit>) => strips.filter(({ ownerId }) => ownerId !== "room");
    const all = onCabinets(lit("great-room", brands));
    expect(new Set(all.map(({ kind }) => kind))).toEqual(new Set(["panel", "toe-kick", "shelf", "cove", "drapery"]));
    for (const { family } of all) expect([family.brand, isPlasteredIn(family)], family.name).toEqual(["PureEdge Lighting", false]);

    // Without anything else from that maker, placeholders stand in, and the notes say where.
    const drywall = createCatalog(full.families.filter((family) => family.brand !== "PureEdge Lighting" || isPlasteredIn(family)));
    const { document, notes, strips } = lit("great-room", brands, drywall);
    expect(new Set(strips.filter(({ ownerId }) => ownerId !== "room").map(({ family }) => family.review))).toEqual(new Set(["generic"]));
    expect(notes).toContain("PureEdge Lighting: the library has nothing for grazing, low glow, shelves and cove on cabinets, so placeholders are used");
    // In the ceiling it belongs, and there is one for it.
    const ceiling = strips.filter(({ ownerId }) => ownerId === "room");
    expect(ceiling).toHaveLength(4);
    for (const { family } of ceiling) expect([family.brand, isPlasteredIn(family)]).toEqual(["PureEdge Lighting", true]);
    // The two kinds of cove share a zone, which has to dim both.
    const cove = document.zones.find(({ name }) => name === "Cove")!;
    for (const { controls } of strips.filter(({ kind }) => kind === "cove").map(({ family }) => family)) expect(controls).toContain(cove.control);
  });

  it.each(["DMF", "Element"])("keeps to one size of trim in a ceiling: %s", (recessed) => {
    for (const color of ["static", "warm-dim"] as const) {
      const { document, lights } = lit("bedroom", { recessed, linear: "QTL", color });
      expect(document.zones.map(({ name }) => name)).toEqual(expect.arrayContaining(["Downlights", "Accents"]));
      expect(new Set(lights.map(openingOf)).size, color).toBe(1);
    }
  });

  it.each(["Element", "Rania", "Modular", "Finiré"])("sets no light into a speaker, a detector or an air slot: %s", (recessed) => {
    for (const id of ["gallery", "kitchen", "bath", "great-room"]) {
      const { document } = lit(id, { recessed, linear: "QTL" });
      const found = studioReport(document, buildScene(document), full).checks;
      expect(found.filter(({ title }) => title === "Light on a ceiling device").map(({ detail }) => detail), id).toEqual([]);
    }
  });

  it("starts warm dimming from one white in the whole room", () => {
    for (const id of ["kitchen", "bedroom"]) {
      const { document } = lit(id, { recessed: "DMF", linear: "QTL", color: "warm-dim" });
      expect(new Set([...document.fixtures, ...document.runs].map(({ product }) => product.cctK)), id).toEqual(new Set([3000]));
    }
  });
});
