import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { resolveProduct } from "../catalog/resolve";
import { HANGING_BAR, HANGING_TUBE, SHELF_LIGHT } from "../catalog/testing/lines";
import { middleOfRow, rowOf, TRACK } from "../catalog/bodies";
import { BAR_ROW, BOX_ROW, HEAD_ROW, TRIM_ROW } from "../catalog/testing/rows";
import { CEILING_RING, HOOP, LOOP, UPRIGHT } from "../catalog/testing/tubes";
import { createCatalog, type LightFamily } from "../catalog/types";
import { DEFAULT_OUTDOORS, daylightAt, daylightOf } from "../daylight/daylight";
import { BANDS, bandShare, throughGlass, windowLight, type Sky } from "../daylight/sky";
import type { Fixture, FixtureMount, LightingScene, LinearRun, Moment, Room, StudioDocument, Vec3 } from "../model/types";
import { addFixtures, defaultChoice } from "../model/operations";
import { TEMPLATES } from "../model/templates";
import { luminanceOf } from "../photometry/color";
import { sampleTable, tableLumens } from "../photometry/distribution";
import { buildScene } from "../scene/build";
import { aimAt, needsFlip } from "./aiming";
import {
  assembleLights,
  automaticWhiteBalance,
  BAND_BRIGHTNESS,
  DAYLIGHT_LUX,
  fixtureAxes,
  GLASS_TRANSMITTANCE,
  layerCct,
  layerMix,
  LayerTable,
  placeRun,
  sunOf,
  warmDimCct,
  withSun,
} from "./assemble";
import { buildBvh } from "./bvh";
import { directLight, directLights, sunThroughGlass, type AreaLight, type SunLight, type SunPane } from "./lights";
import { buildSurfaces } from "./surfaces";

const tunable: LightFamily = {
  ...GENERIC_FAMILIES[0],
  id: "test-tunable",
  review: "proposed",
  colorMode: "tunable",
  cctRange: [1800, 6500],
  options: [{ id: "a", label: "25°", distribution: "spot", form: "downlight", beamDeg: 25, lumens: 600, watts: 9 }],
};
const warmDim: LightFamily = { ...tunable, id: "test-warm-dim", colorMode: "warm-dim", cctRange: [1800, 3000] };
const catalog = createCatalog([...GENERIC_FAMILIES, tunable, warmDim]);

const close = (a: readonly number[], b: readonly number[]) => a.forEach((value, index) => expect(value).toBeCloseTo(b[index], 5));

describe("aiming", () => {
  it("points fixtures where aimAt says", () => {
    const cases: Array<{ position: Vec3; normal: Vec3; target: Vec3 }> = [
      { position: [1, 2.7, 0.5], normal: [0, -1, 0], target: [3, 1.5, -1] },
      { position: [-2, 2.7, 1], normal: [0, -1, 0], target: [-2, 0, 1] },
      { position: [0, 1.8, -2.5], normal: [0, 0, 1], target: [1.2, 0.4, 1] },
      { position: [3, 1.8, 0], normal: [-1, 0, 0], target: [0.5, 2.4, 1.1] },
      { position: [0, 0, 0], normal: [0, 1, 0], target: [1, 2, 0.4] },
    ];
    for (const { position, normal, target } of cases) {
      const { axis } = fixtureAxes({ normal, ...aimAt(position, normal, target) });
      const d = target.map((value, index) => value - position[index]);
      const l = Math.hypot(...d);
      close(axis, d.map((value) => value / l));
    }
  });

  it("faces a wall washer toward its wall", () => {
    // Heading 270 = west; the front must point at the west wall, not away from it.
    const { axis, front } = fixtureAxes({ normal: [0, -1, 0], tilt: 0, heading: 270 });
    close(axis, [0, -1, 0]);
    close(front, [-1, 0, 0]);
  });
});

describe("lights that shine more than one way", () => {
  const room = TEMPLATES.find(({ id }) => id === "empty")!.build(catalog);
  const lit = (familyId: string, place: Pick<Fixture, "mount" | "position" | "normal">) => {
    const { document } = addFixtures({ ...room, fixtures: [] }, [{ product: defaultChoice(catalog.get(familyId)!), ...place }]);
    return assembleLights(document, buildScene(document), catalog, new LayerTable()).fixtures[0];
  };

  it("sends half of the lumens up and half down, from the middle of the light", () => {
    const { product, axis, position } = lit("generic-wall-up-down", { mount: "wall", position: [0.3, 1.6, -2], normal: [0, 0, 1] });
    close(axis, [0, -1, 0]);
    // A box of 100 mm, 4 mm off the wall.
    close(position, [0.3, 1.6, -1.946]);
    const { table } = product;
    expect(tableLumens(table)).toBeCloseTo(1, 6);
    for (const degrees of [0, 10, 18, 40]) {
      const gamma = (degrees * Math.PI) / 180;
      expect(sampleTable(table, Math.PI - gamma, 0)).toBeCloseTo(sampleTable(table, gamma, 0), 6);
    }
    // 36° beam: half of the brightness 18° to the side, whichever way.
    expect(sampleTable(table, Math.PI / 10, 0) / sampleTable(table, 0, 0)).toBeCloseTo(0.5, 2);
    const oneWay = resolveProduct(createCatalog([{ ...product.family, options: [{ ...product.option, bothWays: undefined }] }]), defaultChoice(product.family));
    expect(table.peak).toBeCloseTo(oneWay.table.peak / 2, 6);
  });

  it("shines along the whole length of a hanging bar", () => {
    const document = addFixtures({ ...room, fixtures: [] }, [
      { product: defaultChoice(catalog.get("generic-pendant-bar")!), mount: "pendant", position: [0.2, 2.7, 0.1], normal: [0, -1, 0], drop: 1, heading: 90 },
    ]).document;
    const { lights, fixtures } = assembleLights(document, buildScene(document), catalog, new LayerTable());
    const light = lights.find(({ id }) => id === `fixture/${fixtures[0].fixture.id}`)!;
    if (light.kind !== "line") throw new Error(`A bar is a line, not a ${light.kind}`);
    close(light.start, [-0.37, 1.7, 0.1]);
    close(light.end, [0.77, 1.7, 0.1]);
    expect(light.output).toBe(2400);
    close(fixtures[0].position, [0.2, 1.7, 0.1]);
  });

  it("knows the surface that a light is built into, which gets none of its light", () => {
    type Place = Pick<Fixture, "mount" | "position" | "normal">;
    const horizonOf = (familyId: string, place: Place) => {
      const { document } = addFixtures({ ...room, fixtures: [] }, [{ product: defaultChoice(catalog.get(familyId)!), ...place, tilt: 20 }]);
      const { lights } = assembleLights(document, buildScene(document), catalog, new LayerTable());
      return lights.find(({ id }) => id.startsWith("fixture/"))?.horizon;
    };
    const ceiling: Place = { mount: "ceiling", position: [0.3, 2.7, 0.2], normal: [0, -1, 0] };
    expect(horizonOf("generic-adjustable", ceiling)).toEqual([0, -1, 0]);
    expect(horizonOf("generic-downlight", ceiling)).toEqual([0, -1, 0]);
    expect(horizonOf("generic-in-ground", { mount: "floor", position: [0.3, 0, 0.2], normal: [0, 1, 0] })).toEqual([0, 1, 0]);
    // These stand in front of it, and light it.
    for (const id of ["generic-track", "generic-surface"]) expect(horizonOf(id, ceiling), id).toBeUndefined();
    expect(horizonOf("generic-sconce", { mount: "wall", position: [0.3, 1.6, -2], normal: [0, 0, 1] })).toBeUndefined();
  });

  describe("from several cells in a row", () => {
    const own = createCatalog([TRIM_ROW, BOX_ROW, HEAD_ROW, BAR_ROW, { ...BAR_ROW, id: "wash-row", options: BAR_ROW.options.map((option) => ({ ...option, distribution: "wall-wash" })) }]);
    const shine = (familyId: string, size = 0, heading = 0) => {
      const family = own.get(familyId)!;
      const document = addFixtures({ ...room, fixtures: [] }, [{ product: defaultChoice(family, family.options[size]), mount: "ceiling", position: [0.2, 2.7, 0.1], normal: [0, -1, 0], heading }]).document;
      const { lights, fixtures } = assembleLights(document, buildScene(document), own, new LayerTable());
      return { light: lights.find(({ id }) => id === `fixture/${fixtures[0].fixture.id}`)!, placed: fixtures[0], row: rowOf(fixtures[0].product)! };
    };

    it("starts below the middle of its cells, and not of its body", () => {
      close(shine("trim-row").placed.position, [0.2, 2.692, 0.1]);
      close(shine("head-row").placed.position, [0.2, 2.7 - 0.112 - 0.005, 0.1]);
      // It faces north, and its two cells are at its western end.
      const { placed, row, light } = shine("box-row");
      expect(middleOfRow(row)).toBeGreaterThan(0.03);
      expect(light.kind).toBe("point");
      expect(Math.abs(placed.position[0] - 0.2)).toBeCloseTo(middleOfRow(row), 9);
      close([placed.position[1], placed.position[2]], [2.7 - 0.062 - 0.005, 0.1]);
      const turned = shine("box-row", 0, 180).placed;
      expect(turned.position[0] - 0.2).toBeCloseTo(0.2 - placed.position[0], 9);
    });

    it("shines along the cells of a long bar, and from one point for a short one", () => {
      expect(shine("bar-row").light.kind).toBe("point");
      const { light, placed, row } = shine("bar-row", 1);
      if (light.kind !== "line") throw new Error(`A long bar is a line, not a ${light.kind}`);
      // 24 cells that are 12.5 mm apart.
      expect(Math.abs(light.end[0] - light.start[0])).toBeCloseTo(23 * 0.0125, 9);
      expect((light.end[0] + light.start[0]) / 2).toBeCloseTo(placed.position[0], 9);
      expect(light.start[1]).toBeCloseTo(2.7 - TRACK.height - row.height - 0.005, 9);
      expect(light.output).toBe(2160);
      // A beam that isn't round can't come from a line.
      expect(shine("wash-row", 1).light.kind).toBe("point");
    });
  });

  describe("as one glowing tube", () => {
    const products = createCatalog([...GENERIC_FAMILIES, HOOP, LOOP, UPRIGHT]);
    const sourceOf = (familyId: string, file?: string) => {
      const product = { ...defaultChoice(products.get(familyId)!), ...(file ? { iesId: "file" } : {}) };
      const added = addFixtures({ ...room, fixtures: [] }, [{ product, mount: "pendant", position: [0.2, 2.7, 0.1], normal: [0, -1, 0], drop: 1, heading: 90 }]).document;
      const document: StudioDocument = { ...added, ies: file ? [{ id: "file", name: "test.ies", text: file }] : [] };
      const { lights, fixtures } = assembleLights(document, buildScene(document), products, new LayerTable());
      return { light: lights.find(({ id }) => id === `fixture/${fixtures[0].fixture.id}`)!, placed: fixtures[0] };
    };
    const ringOf = (familyId: string, file?: string) => {
      const { light } = sourceOf(familyId, file);
      if (light.kind !== "ring") throw new Error(`${familyId} is a ring, not a ${light.kind}`);
      return light;
    };
    /** A file of a light that shines down only. */
    const spot = iesText((degrees) => Math.max(0, Math.cos((degrees * Math.PI) / 180)) ** 8 * 1000);

    it("shines from all around a ring, level or upright, along the middle of its tube", () => {
      const hoop = ringOf("pendant-hoop");
      close(hoop.center, [0.2, 1.7, 0.1]);
      for (const half of [hoop.halfU, hoop.halfV]) {
        expect(Math.hypot(...half)).toBeCloseTo(0.485, 6);
        expect(half[1]).toBeCloseTo(0, 6);
      }
      const loop = ringOf("pendant-loop");
      // It hangs along the room, as its heading says.
      close(loop.halfU, [0.485, 0, 0]);
      close(loop.halfV, [0, -0.485, 0]);
      for (const ring of [hoop, loop]) {
        expect(ring.output).toBe(2000);
        // Every piece of it shines around the tube, so it has no side of its own.
        expect(ring.front).toBeNull();
        expect(Math.abs(ring.axis[0] * ring.halfU[0] + ring.axis[1] * ring.halfU[1] + ring.axis[2] * ring.halfU[2])).toBeLessThan(1e-9);
      }
    });

    it("shines along an upright tube, between the caps at its ends", () => {
      const { light } = sourceOf("pendant-tube");
      if (light.kind !== "line") throw new Error(`A tube is a line, not a ${light.kind}`);
      const [low, high] = [light.start, light.end].sort((a, b) => a[1] - b[1]);
      close(low, [0.2, 1.7 - 0.5 + 0.04, 0.1]);
      close(high, [0.2, 1.7 + 0.5 - 0.04, 0.1]);
      expect(light.output).toBe(2000);
    });

    it("shines around a flat ring as its beam says, up and down", () => {
      const ring = ringOf("generic-pendant-ring");
      close(ring.center, [0.2, 1.7, 0.1]);
      close(ring.axis, [0, -1, 0]);
      expect(ring.front).not.toBeNull();
      expect(Math.hypot(...ring.halfU)).toBeGreaterThan(0.4);
      expect(Math.hypot(...ring.halfU)).toBeLessThan(0.45);
      expect(tableLumens(ring.table)).toBeCloseTo(1, 6);
      expect(sampleTable(ring.table, Math.PI, 0)).toBeCloseTo(sampleTable(ring.table, 0, 0), 6);
    });

    it("shines as a loaded file says, which was measured on the whole light as it hangs", () => {
      for (const id of ["pendant-hoop", "pendant-loop"]) {
        const ring = ringOf(id, spot);
        close(ring.axis, [0, -1, 0]);
        expect(ring.front, id).not.toBeNull();
        expect(sampleTable(ring.table, 0, 0), id).toBeGreaterThan(0.5);
        expect(sampleTable(ring.table, Math.PI / 2, 0), id).toBeCloseTo(0, 3);
      }
      const { light } = sourceOf("pendant-tube", spot);
      if (light.kind !== "line") throw new Error(`A tube is a line, not a ${light.kind}`);
      close(light.axis, [0, -1, 0]);
    });
  });

  it("shines down from all around a ring in the ceiling", () => {
    const products = createCatalog([CEILING_RING]);
    const document = addFixtures({ ...room, fixtures: [], runs: [], elements: [] }, [{ product: defaultChoice(CEILING_RING), mount: "ceiling", position: [0.2, 2.7, 0.1], normal: [0, -1, 0] }]).document;
    const [light] = assembleLights(document, buildScene(document), products, new LayerTable()).lights;
    if (light.kind !== "ring") throw new Error(`A ring is a ring, not a ${light.kind}`);
    close(light.center, [0.2, 2.692, 0.1]);
    close(light.axis, [0, -1, 0]);
    expect(Math.hypot(...light.halfU)).toBeCloseTo(0.493, 6);
    // Two metres below its middle every piece of it is as far away and as far aside.
    const lux = new Float32Array(1);
    const below = { samples: Float32Array.of(0.2, 0.692, 0.1), normals: Float32Array.of(0, 1, 0) };
    directLight(buildBvh(new Float32Array(0), new Uint32Array(0)), below, light, 0, 1, lux);
    const away = Math.hypot(2, 0.493);
    expect(lux[0] * Math.PI * (away / 2) ** 2 * away ** 2).toBeCloseTo(1, 2);
  });

  it("leads the cord of a lamp to a wall of its own room, or along it where the outlet has no place", () => {
    const cord = (x: number, z: number) => lit("generic-floor-lamp", { mount: "floor", position: [x, 0, z], normal: [0, 1, 0] }).cord!;
    const { width, depth } = room.room;
    close(cord(0.2, 0.6 - depth / 2), [0, -1]);
    close(cord(width / 2 - 0.7, 0.1), [1, 0]);
    // 0.3 m from the north wall, east of its middle: along the wall to the west.
    close(cord(0.8, 0.3 - depth / 2), [-1, 0]);
  });
});

const run = (extra: Partial<LinearRun> = {}): LinearRun => ({
  id: "r1",
  tag: "L1",
  product: { familyId: "generic-linear", optionId: "generic", cctK: 3000, finish: "", generic: { beamDeg: 120, lumens: 200, watts: 2.5 } },
  slotId: null,
  start: [0, 1, 0],
  end: [2, 1, 0],
  normal: [0, -1, 0],
  roll: 0,
  led: "full",
  ledLength: null,
  zoneId: "z",
  notes: "",
  ...extra,
});

describe("linear runs", () => {
  const product = resolveProduct(catalog, run().product);
  it.each([
    ["full", [0, 1, 0], [2, 1, 0]],
    ["centered", [0.25, 1, 0], [1.75, 1, 0]],
    ["start", [0, 1, 0], [1.5, 1, 0]],
    ["end", [0.5, 1, 0], [2, 1, 0]],
  ] as const)("lights the right part of the channel: %s", (led, from, to) => {
    const placed = placeRun(run({ led, ledLength: led === "full" ? null : 1.5 }), product, [], 0);
    close(placed.litStart, from);
    close(placed.litEnd, to);
    expect(placed.length).toBeCloseTo(2);
    expect(placed.litLength).toBeCloseTo(led === "full" ? 2 : 1.5);
  });

  describe("on cables", () => {
    const own = createCatalog([HANGING_BAR, HANGING_TUBE, SHELF_LIGHT]);
    const room = { ...TEMPLATES.find(({ id }) => id === "empty")!.build(catalog), runs: [] };
    const hung = (id: string, y: number, change: Partial<LinearRun> = {}) => {
      const document = { ...room, runs: [run({ product: defaultChoice(own.get(id)!), start: [-1, y, 0], end: [1, y, 0], normal: [0, -1, 0], ...change })] };
      return assembleLights(document, buildScene(document), own, new LayerTable()).runs[0];
    };

    it("hangs where it was put, straight down from the ceiling", () => {
      const placed = hung("hanging-bar", 1.7, { roll: 40 });
      close(placed.start, [-1, 1.7, 0]);
      close(placed.axis, [0, -1, 0]);
      expect(placed.cables).toHaveLength(2);
      for (const { top } of placed.cables!) expect(top[1]).toBeCloseTo(room.room.height, 9);
      expect(hung("shelf-light", 1.7).cables).toBeUndefined();
    });

    it("never goes up into the ceiling, and never has cables in millwork", () => {
      const high = hung("hanging-bar", 9);
      expect(high.start[1]).toBeLessThan(room.room.height - 0.05);
      expect(high.end[1]).toBe(high.start[1]);
      expect(hung("hanging-bar", 1.7, { slotId: "gone/edge" }).cables).toBeUndefined();
    });
  });

  it("never lights more than the channel holds", () => {
    expect(placeRun(run({ led: "centered", ledLength: 9 }), product, [], 0).litLength).toBeCloseTo(2);
  });

  it("throws an asymmetric lens at the wall from above and into the room from a cove", () => {
    const room: Room = { width: 6, depth: 5, height: 2.75, ceiling: { type: "flat" }, finishes: { floor: "", ceiling: "", north: "", east: "", south: "", west: "" }, baseboard: true };
    const down: Vec3 = [0, -1, 0];
    const up: Vec3 = [0, 1, 0];
    const ways: Array<{ start: Vec3; end: Vec3; normal: Vec3; toward: Vec3 }> = [
      { start: [-2, 2.7, -2.3], end: [2, 2.7, -2.3], normal: down, toward: [0, 0, -1] },
      { start: [2, 2.7, -2.3], end: [-2, 2.7, -2.3], normal: down, toward: [0, 0, -1] },
      { start: [2.8, 2.7, -2], end: [2.8, 2.7, 2], normal: down, toward: [1, 0, 0] },
      { start: [-2, 2.6, -2.3], end: [2, 2.6, -2.3], normal: up, toward: [0, 0, 1] },
      { start: [-2.8, 2.6, 2], end: [-2.8, 2.6, -2], normal: up, toward: [1, 0, 0] },
    ];
    for (const { start, end, normal, toward } of ways) {
      const placed = placeRun(run({ start, end, normal, flip: needsFlip(room, start, end, normal) }), product, [], 0);
      // The solver puts an asymmetric lens's brighter side at cross(axis, along).
      const along = placed.litEnd.map((value, index) => value - placed.litStart[index]) as Vec3;
      const [ax, ay, az] = placed.axis;
      close([ay * along[2] - az * along[1], az * along[0] - ax * along[2], ax * along[1] - ay * along[0]].map((v) => v / placed.length + 0), toward);
      close(placed.axis, normal);
    }
  });

  it("carries the right total output", () => {
    // 200 lm/ft over 2 m = 200 x 2 / 0.3048.
    const document = { ...TEMPLATES.find((item) => item.id === "empty")!.build(catalog), runs: [run()] };
    const plan = assembleLights({ ...document, zones: [{ id: "z", name: "Z", control: "phase" }] }, buildScene(document), catalog, new LayerTable());
    expect(plan.lights.find((light) => light.id === "run/r1")!.output).toBeCloseTo(1312.34, 1);
  });
});

const fixture = (id: string, zoneId: string, familyId: string, cctK = 3000): Fixture => ({
  id,
  tag: id,
  product: { familyId, optionId: familyId.startsWith("generic") ? "generic" : "a", cctK, finish: "White" },
  mount: "ceiling",
  position: [0, 2.75, 0],
  normal: [0, -1, 0],
  tilt: 0,
  heading: 0,
  drop: 0,
  zoneId,
  notes: "",
});

type Candela = (degrees: number, around: number) => number;

/** An IES file with this candela at each angle from straight down, and around from the 0 plane. */
function iesText(candela: Candela) {
  const down = Array.from({ length: 73 }, (_, i) => i * 2.5);
  const around = [0, 90, 180, 270, 360];
  const rows = around.map((c) => down.map((g) => candela(g, c).toFixed(2)).join(" "));
  return ["IESNA:LM-63-2002", "TILT=NONE", `1 -1 1 ${down.length} ${around.length} 1 2 0 0 0`, "1 1 10", down.join(" "), around.join(" "), ...rows, ""].join("\n");
}

describe("lights on walls, tables and floors", () => {
  const room = TEMPLATES.find((item) => item.id === "empty")!.build(catalog);
  const { width, depth, height } = room.room;
  const north = -depth / 2;
  const into: Vec3 = [0, 0, 1];
  const up: Vec3 = [0, 1, 0];
  const down: Vec3 = [0, -1, 0];

  /** Lux from one light alone at any point, with nothing in the way; `candela` stands for an IES file that is loaded for it. */
  function lit(form: string, mount: FixtureMount, position: Vec3, normal: Vec3, candela?: Candela) {
    const light: Fixture = {
      ...fixture("1", room.zones[0].id, `generic-${form}`),
      mount,
      position,
      normal,
      drop: mount === "pendant" ? 0.9 : 0,
    };
    if (candela) light.product.iesId = "file";
    const document: StudioDocument = { ...room, fixtures: [light], ies: candela ? [{ id: "file", name: "test.ies", text: iesText(candela) }] : [] };
    const source = assembleLights(document, buildScene(document), catalog, new LayerTable()).lights.find((item) => item.id === "fixture/1")!;
    const nothing = buildBvh(new Float32Array(0), new Uint32Array(0));
    return (point: Vec3, facing: Vec3) => {
      const out = new Float32Array(1);
      directLight(nothing, { samples: new Float32Array(point), normals: new Float32Array(facing) }, source, 0, 1, out);
      return out[0] * source.output;
    };
  }

  it("throws a picture light's beam on the wall below it", () => {
    const at = lit("picture", "wall", [0, 2, north], into);
    const [near, middle, far] = [0.1, 0.5, 1].map((drop) => at([0, 2 - drop, north], into));
    expect(near).toBeGreaterThan(middle);
    expect(middle).toBeGreaterThan(150);
    expect(far).toBeGreaterThan(20);
    // Nothing on the ceiling, and next to nothing in the eyes of someone who looks at the picture.
    expect(at([0, height, north + 0.3], down)).toBe(0);
    expect(at([0, 1.6, north + 1.5], [0, 0, -1])).toBeLessThan(middle * 0.02);

    let lumens = 0;
    for (let x = 0.01 - width / 2; x < width / 2; x += 0.02) for (let y = 0.01; y < height; y += 0.02) lumens += at([x, y, north], into) * 0.02 ** 2;
    expect(lumens / 350).toBeGreaterThan(0.6);
  });

  it("lets a sconce glow up and down", () => {
    const at = lit("sconce", "wall", [0, 1.7, north], into);
    // Candela: lux times the distance squared.
    const [floor, ceiling] = [at([0, 0, north + 0.11], up) * 1.7 ** 2, at([0, height, north + 0.11], down) * (height - 1.7) ** 2];
    expect(floor).toBeCloseTo(ceiling, 1);
    expect(floor).toBeGreaterThan(at([0, 1.7, north + 1.11], [0, 0, -1]) * 3);
  });

  it("reads 0 degrees of a maker's IES file as straight down on every mount", () => {
    const upward: Candela = (degrees) => (degrees > 90 ? 1000 * Math.cos((degrees * Math.PI) / 180) ** 2 : 0);
    const downward: Candela = (degrees) => upward(180 - degrees, 0);
    const both: Candela = (degrees) => 0.6 * (upward(degrees, 0) + downward(degrees, 0));

    const sconce = lit("sconce", "wall", [0, 1.5, north], into, both);
    expect(sconce([0, 0, north + 0.11], up)).toBeCloseTo(600 / 1.5 ** 2, 0);
    expect(sconce([0, height, north + 0.11], down)).toBeCloseTo(600 / (height - 1.5) ** 2, 0);
    expect(sconce([0, 1.5, -north], [0, 0, -1])).toBeLessThan(0.1);

    // A torchiere lights the ceiling above its bulb, 1.48 m up.
    const torchiere = lit("floor-lamp", "floor", [1, 0, 0], up, upward);
    expect(torchiere([1, height, 0], down)).toBeCloseTo(1000 / (height - 1.48) ** 2, 0);
    expect(torchiere([1.2, 0, 0], up)).toBe(0);

    const straightDown: Array<{ form: string; mount: FixtureMount; from: Vec3; normal: Vec3; bulb: Vec3 }> = [
      { form: "table-lamp", mount: "floor", from: [1, 0.6, 0], normal: up, bulb: [1, 1.03, 0] },
      { form: "step", mount: "wall", from: [0, 1.2, north], normal: into, bulb: [0, 1.2, north + 0.008] },
      { form: "picture", mount: "wall", from: [0, 2, north], normal: into, bulb: [0, 2, north + 0.17] },
      { form: "downlight", mount: "ceiling", from: [0, height, 0], normal: down, bulb: [0, height - 0.008, 0] },
      { form: "pendant-globe", mount: "pendant", from: [0, height, 0], normal: down, bulb: [0, height - 0.9, 0] },
    ];
    for (const { form, mount, from, normal, bulb: [x, y, z] } of straightDown) {
      const at = lit(form, mount, from, normal, downward);
      expect(at([x, 0, z], up), form).toBeCloseTo(1000 / y ** 2, 0);
      expect(at([x, height, z], down), form).toBe(0);
    }
  });

  it("turns the side an IES file throws to into the room, but to the picture for a picture light", () => {
    const oneSided: Candela = (degrees, around) => (degrees < 90 && around % 360 === 0 ? 1000 : 0);
    for (const [form, side] of [["sconce", 1], ["step", 1], ["picture", -1]] as const) {
      const at = lit(form, "wall", [0, 2, north], into, oneSided);
      const [toward, away] = [side, -side].map((way) => at([0, 0, north + way * 1.2], up));
      expect(toward, form).toBeGreaterThan(away * 5);
    }
  });
});

const scene = (zones: LightingScene["zones"]): LightingScene => ({ id: "s", name: "S", zones });

describe("dimming layers", () => {
  const base = TEMPLATES.find((item) => item.id === "empty")!.build(catalog);
  const document: StudioDocument = {
    ...base,
    zones: [
      { id: "a", name: "A", control: "phase" },
      { id: "b", name: "B", control: "phase" },
    ],
    fixtures: [
      fixture("1", "a", "generic-downlight", 2700),
      fixture("2", "a", "generic-downlight", 2700),
      fixture("3", "a", "generic-downlight", 4000),
      fixture("4", "b", "generic-downlight", 2700),
      fixture("5", "b", "test-tunable"),
      fixture("6", "b", "test-warm-dim"),
    ],
  };
  const plan = assembleLights(document, buildScene(document), catalog, new LayerTable());
  const layerOf = (id: string) => plan.fixtures.find((item) => item.fixture.id === id)!.layer;
  const info = (id: string) => plan.layers.find((item) => item.index === layerOf(id))!;

  it("groups lights that dim and change color together", () => {
    expect(layerOf("1")).toBe(layerOf("2"));
    expect(new Set(["1", "3", "4", "5", "6"].map(layerOf)).size).toBe(5);
  });

  it("follows the scene: level, tunable white and warm dim", () => {
    const set = scene({ a: { level: 0.5, cctK: 5000, color: null }, b: { level: 0.25, cctK: 5000, color: null } });
    const mix = layerMix(plan.layers, set, null, 6504);
    expect(mix.get(layerOf("1"))!.level).toBe(0.5);
    expect(mix.get(layerOf("5"))!.level).toBe(0.25);
    // A fixed-white fixture ignores the zone's color temperature; a tunable one follows it.
    expect(layerCct(info("1"), set, null)).toBe(2700);
    expect(layerCct(info("5"), set, null)).toBe(5000);
    expect(layerCct(info("6"), set, null)).toBeGreaterThan(1800);
    expect(layerCct(info("6"), set, null)).toBeLessThan(3000);
    // Zones missing from a scene are off.
    expect(layerMix(plan.layers, scene({}), null, 6504).get(layerOf("1"))!.level).toBe(0);
  });

  it("keeps tunable light inside the product's range", () => {
    const set = scene({ b: { level: 1, cctK: 12000, color: null } });
    expect(layerCct(info("5"), set, null)).toBe(6500);
  });

  it("warms as it dims, ending at the published range", () => {
    expect(warmDimCct([1800, 3000], 1)).toBe(3000);
    expect(warmDimCct([1800, 3000], 0)).toBe(1800);
    expect(warmDimCct([1800, 3000], 0.1)).toBeLessThan(warmDimCct([1800, 3000], 0.5));
  });

  it("balances white near the light that is on", () => {
    const warm = automaticWhiteBalance(plan.layers, scene({ a: { level: 1, cctK: null, color: null } }), null);
    const cool = automaticWhiteBalance(plan.layers, scene({ b: { level: 1, cctK: 6500, color: null } }), null);
    expect(warm).toBeGreaterThan(2700);
    expect(warm).toBeLessThan(cool);
  });

  it("balances for light bounced off warm surfaces once it is known", () => {
    const set = scene({ a: { level: 1, cctK: null, color: null } });
    const inLayer = (rgb: [number, number, number]) => new Map(plan.layers.map(({ index, lumens }) => [index, rgb.map((value) => value * lumens) as [number, number, number]]));
    const lamps = automaticWhiteBalance(plan.layers, set, null);
    expect(automaticWhiteBalance(plan.layers, set, null, new Map())).toBe(lamps);
    // White surfaces change nothing; a wood floor moves the balance toward its color.
    expect(automaticWhiteBalance(plan.layers, set, null, inLayer([0.04, 0.04, 0.04]))).toBe(lamps);
    expect(automaticWhiteBalance(plan.layers, set, null, inLayer([0.04, 0.03, 0.022]))).toBeLessThan(lamps - 200);
    // Zones that are off don't count, whatever they would add.
    expect(automaticWhiteBalance(plan.layers, scene({}), null, inLayer([0.04, 0.03, 0.022]))).toBe(3400);
  });

  it("leaves chosen colors alone", () => {
    const colored = plan.layers.map((layer) => ({ ...layer, colorMode: "full-color" as const }));
    const blue = scene({ a: { level: 1, cctK: null, color: "#2040ff" }, b: { level: 1, cctK: 3000, color: null } });
    const onlyWhite = scene({ b: { level: 1, cctK: 3000, color: null } });
    expect(automaticWhiteBalance(colored, blue, null)).toBe(automaticWhiteBalance(colored, onlyWhite, null));
  });
});

describe("resolving products", () => {
  it("opens designs whose product has left the catalog, with a clear label and no light", () => {
    const resolved = resolveProduct(catalog, { familyId: "gone", optionId: "x", cctK: 3000, finish: "" });
    expect(resolved.lumens).toBe(0);
    expect(resolved.family.name).toMatch(/not in this version/);
  });

  it("says what it assumed about a cited product without photometry", () => {
    const resolved = resolveProduct(catalog, { familyId: "test-tunable", optionId: "a", cctK: 3000, finish: "" });
    expect(resolved.assumptions.join(" ")).toMatch(/beam angle alone/);
    expect(resolved.measured).toBe(false);
  });
});

describe("daylight in the plan", () => {
  const great = TEMPLATES.find(({ id }) => id === "great-room")!.build(catalog);
  const at = (moment: Partial<Moment>): StudioDocument => ({ ...great, view: { ...great.view, outdoors: { ...DEFAULT_OUTDOORS, ...moment } } });
  const geometry = buildScene(great);
  const windows = geometry.openings.filter(({ window }) => window).length;
  const nothing = buildSurfaces([]).bvh;

  it("has one light for each part of the outdoors behind every window, the same at any time", () => {
    const table = new LayerTable();
    const plan = assembleLights(at({ time: 12 * 60 }), geometry, catalog, table);
    const panes = plan.lights.filter((light): light is AreaLight => light.kind === "area");
    expect(panes).toHaveLength(windows * BANDS.length);
    // Windows in one wall see the same sky and dim together.
    expect(plan.layers.filter(({ window }) => window)).toHaveLength(BANDS.length);
    const later = assembleLights(at({ time: 20 * 60, sky: "overcast" }), geometry, catalog, table);
    expect(later.lights.filter(({ kind }) => kind === "area")).toEqual(panes);
    // Time and weather come in as the strength of the layers.
    const [noon, night] = [at({ time: 12 * 60 }), at({ time: 22 * 60 })].map((document) => layerMix(plan.layers, document.scenes[0], daylightOf(document), 5500));
    const { onGlass } = daylightOf(at({ time: 12 * 60 }));
    for (const { index, window } of plan.layers) {
      if (!window) continue;
      expect(noon.get(index)!.level).toBeCloseTo(onGlass(90)[window.band].lux / DAYLIGHT_LUX, 9);
      expect(night.get(index)!.level).toBeLessThan(noon.get(index)!.level / 1000);
    }
  });

  describe("through a window", () => {
    const plan = assembleLights(great, geometry, catalog, new LayerTable());
    const panes = plan.lights.filter((light): light is AreaLight => light.kind === "area" && light.id.startsWith("sky/0/"));
    const bandOf = ({ id }: AreaLight) => id.split("/")[2] as (typeof BANDS)[number];
    const [{ center, halfU, halfV, axis }] = panes;
    const [w, h] = [Math.hypot(...halfU) * 2, Math.hypot(...halfV) * 2];
    /** Lux on the glass from each side of a late afternoon: the low sky is far brighter than the ground. */
    const levels = { ground: 2000, low: 9600, high: 2200 };

    /** Lux from the window at each point, as the solver adds it up. */
    const solved = (points: Vec3[], normal: Vec3) => {
      const out = new Float32Array(points.length * panes.length);
      directLights(nothing, { samples: Float32Array.from(points.flat()), normals: Float32Array.from(points.flatMap(() => normal)) }, panes, 0, points.length, out);
      return points.map((_, i) => panes.reduce((sum, pane, k) => sum + (out[k * points.length + i] * pane.output * levels[bandOf(pane)]) / DAYLIGHT_LUX, 0));
    };
    /** The same from very many small pieces, each as bright as the outdoors behind it less what the glass holds back. */
    const exact = (point: Vec3, normal: Vec3) => {
      const steps = 80;
      let lux = 0;
      for (let i = 0; i < steps; i += 1) {
        for (let k = 0; k < steps; k += 1) {
          const d = [0, 1, 2].map((n) => center[n] + halfU[n] * ((2 * i + 1) / steps - 1) + halfV[n] * ((2 * k + 1) / steps - 1) - point[n]);
          const far = Math.hypot(...d);
          const cosGlass = -(d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]) / far;
          const cosHere = (d[0] * normal[0] + d[1] * normal[1] + d[2] * normal[2]) / far;
          if (cosGlass <= 0 || cosHere <= 0) continue;
          const bright = BANDS.reduce((sum, band) => sum + BAND_BRIGHTNESS[band] * levels[band] * bandShare(band, d[1] / far), 0);
          lux += (bright * GLASS_TRANSMITTANCE * throughGlass(cosGlass) * cosGlass * cosHere * w * h) / (far * far * steps * steps);
        }
      }
      return lux;
    };

    it.each([
      ["a table", [0, 1, 0], 0.06],
      ["the ceiling", [0, -1, 0], 0.05],
      ["the wall across", [1, 0, 0], 0.05],
    ] as Array<[string, Vec3, number]>)("lights %s as the outdoors would", (_name, normal, most) => {
      const heights = normal[1] > 0 ? [0.1, 0.75] : normal[1] < 0 ? [2.1, 2.6] : [0.3, 1.1, 1.6, 2.3];
      const points = [1, 2, 4, 7].flatMap((away) => heights.flatMap((y) => [-1.4, 0.3].map((z): Vec3 => [center[0] - away, y, center[2] + z])));
      solved(points, normal).forEach((lux, i) => expect(Math.abs(lux / exact(points[i], normal) - 1), points[i].join(", ")).toBeLessThan(most));
    });

    it("draws no steps on a wall where the horizon passes", () => {
      const points = Array.from({ length: 230 }, (_, i): Vec3 => [center[0] - 5, 0.2 + i * 0.01, 0.4]);
      const lux = solved(points, [1, 0, 0]);
      const steps = lux.slice(1).map((value, i) => Math.abs(value - lux[i]) / Math.max(...lux));
      expect(Math.max(...steps)).toBeLessThan(0.015);
    });
  });

  it("is as bright behind the glass as the sky that shines in", () => {
    // Everything outside is equally bright, 1000 cd/m2, ground and sky alike.
    const sky = daylightAt(great.site, { ...DEFAULT_OUTDOORS, time: 720 }).sky;
    const even: Sky = { ...sky, cover: 0, clear: { ...sky.clear, light: new Float32Array(sky.clear.light.length).fill(1000) }, ground: [1000, 1000, 1000] };
    const lux = windowLight(even, 90);
    for (const band of BANDS) expect((luminanceOf(lux[band]) * BAND_BRIGHTNESS[band]) / 1000, band).toBeCloseTo(1, 1);
  });

  it("knows how bright the glass itself is", () => {
    // The light of a band, spread over the directions it comes from, adds up to the lux on the glass again.
    for (const band of BANDS) {
      let lux = 0;
      const steps = 400;
      for (let i = 0; i < steps; i += 1) {
        const cos = (i + 0.5) / steps;
        for (let k = 0; k < steps; k += 1) {
          const up = Math.sqrt(1 - cos * cos) * Math.sin((2 * Math.PI * (k + 0.5)) / steps);
          const height = (Math.asin(up) * 180) / Math.PI;
          const high = Math.min(1, Math.max(0, (height - 8) / 52));
          const share = band === "ground" ? (up < 0 ? 1 : 0) : up < 0 ? 0 : band === "high" ? high : 1 - high;
          lux += (BAND_BRIGHTNESS[band] * throughGlass(cos) * share * cos * 2 * Math.PI) / (steps * steps);
        }
      }
      expect(lux, band).toBeCloseTo(1, 2);
    }
  });

  it("moves the sun without touching anything else", () => {
    const table = new LayerTable();
    const plan = assembleLights(at({ time: 15 * 60 }), geometry, catalog, table);
    const sunIn = (lights: typeof plan.lights) => lights.find((light): light is SunLight => light.kind === "sun" && light.id === "sun");
    const before = sunIn(plan.lights)!;
    const { beam } = daylightOf(at({ time: 15 * 60 })).sky;
    before.axis.forEach((value, k) => expect(value).toBeCloseTo(-beam!.toward[k], 9));
    const moved = withSun(plan, at({ time: 17 * 60 }), geometry, table);
    const after = sunIn(moved.lights)!;
    expect(after.layer).toBe(before.layer);
    expect(after.axis[1]).toBeGreaterThan(before.axis[1]);
    expect(moved.lights.filter(({ kind }) => kind !== "sun")).toEqual(plan.lights.filter(({ kind }) => kind !== "sun"));
    // In the morning the sun is behind the house.
    expect(sunIn(withSun(plan, at({ time: 9 * 60 }), geometry, table).lights)).toBeUndefined();
    expect(sunIn(withSun(plan, at({ time: 15 * 60, sky: "overcast" }), geometry, table).lights)).toBeUndefined();
  });

  it("works out the sun of scenes with a time of their own ahead", () => {
    const table = new LayerTable();
    const plan = assembleLights(at({ time: 15 * 60 }), geometry, catalog, table);
    const named = (name: string) => great.scenes.find((item) => item.name === name)!;
    const suns = (lights: typeof plan.lights) => lights.filter((light) => light.kind === "sun").map(({ id, later }) => [id, later ?? false]);
    expect(sunOf(named("Movie"))).toBe("sun");
    // The room's own sun is on; the afternoon's waits. The moon at half past two shines in, too.
    expect(suns(plan.lights)).toEqual(expect.arrayContaining([["sun", false], [sunOf(named("Afternoon")), true]]));
    const afternoon = withSun(plan, { ...at({ time: 15 * 60 }), activeSceneId: named("Afternoon").id }, geometry, table);
    expect(suns(afternoon.lights)).toEqual(expect.arrayContaining([["sun", true], [sunOf(named("Afternoon")), false]]));
    // Each scene gets the light of its own sun only.
    const mix = layerMix(plan.layers, named("Afternoon"), daylightOf(great, named("Afternoon")), 5000);
    for (const { index, key, colorMode } of plan.layers) if (colorMode === "sun") expect(mix.get(index)!.level > 0, key).toBe(key === sunOf(named("Afternoon")));
  });

  it("takes the glass that the sun came through", () => {
    // A room of 6 x 4 m with the sun in the southwest, a third of the way up.
    const west: SunPane = { center: [-3, 1.5, 0], right: [0, -1], half: [2, 9], glass: 0.9 };
    const south: SunPane = { center: [0, 1.5, 2], right: [-1, 0], half: [3, 9], glass: 0.6 };
    const sun: SunLight = { kind: "sun", id: "sun", layer: 0, output: 1, axis: [0.8, -0.36, -0.48], panes: [west, south] };
    for (let x = -2.9; x < 3; x += 0.37) {
      for (let z = -1.9; z < 2; z += 0.31) {
        const toWest = (x + 3) / 0.8;
        const toSouth = (2 - z) / 0.48;
        expect(sunThroughGlass(sun, x, 0, z)).toBe(toWest < toSouth ? 0.9 : 0.6);
      }
    }
    // Straight from the south there is only one way in.
    const straight: SunLight = { ...sun, axis: [0, -0.6, -0.8], panes: [south] };
    expect(sunThroughGlass(straight, 2.9, 0, -1.9)).toBe(0.6);
    // Things on a window sill are behind the plane of the wall, and get it too.
    expect(sunThroughGlass(straight, 1, 1, 2.2)).toBe(0.6);
    // A point at the edge of a patch of sunlight looks past its window, but the light around it came through there.
    expect(sunThroughGlass({ ...straight, panes: [{ ...south, half: [0.5, 0.8] }, { ...south, center: [2, 1.5, 2], half: [0.5, 0.8], glass: 0.4 }] }, 0.6, 0, 0)).toBe(0.6);
  });
});
