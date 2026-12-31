import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { resolveProduct } from "../catalog/resolve";
import { createCatalog, type LightFamily } from "../catalog/types";
import type { Fixture, LightingScene, LinearRun, StudioDocument, Vec3 } from "../model/types";
import { TEMPLATES } from "../model/templates";
import { buildScene } from "../scene/build";
import { aimAt, needsFlip } from "./aiming";
import { assembleLights, automaticWhiteBalance, fixtureAxes, layerCct, layerMix, LayerTable, placeRun, warmDimCct } from "./assemble";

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

  it("never lights more than the channel holds", () => {
    expect(placeRun(run({ led: "centered", ledLength: 9 }), product, [], 0).litLength).toBeCloseTo(2);
  });

  it("throws an asymmetric lens at the wall from above and into the room from a cove", () => {
    const room = { width: 6, depth: 5 };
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
    const mix = layerMix(plan.layers, set, "night", 6504);
    expect(mix.get(layerOf("1"))!.level).toBe(0.5);
    expect(mix.get(layerOf("5"))!.level).toBe(0.25);
    // A fixed-white fixture ignores the zone's color temperature; a tunable one follows it.
    expect(layerCct(info("1"), set, "night")).toBe(2700);
    expect(layerCct(info("5"), set, "night")).toBe(5000);
    expect(layerCct(info("6"), set, "night")).toBeGreaterThan(1800);
    expect(layerCct(info("6"), set, "night")).toBeLessThan(3000);
    // Zones missing from a scene are off.
    expect(layerMix(plan.layers, scene({}), "night", 6504).get(layerOf("1"))!.level).toBe(0);
  });

  it("keeps tunable light inside the product's range", () => {
    const set = scene({ b: { level: 1, cctK: 12000, color: null } });
    expect(layerCct(info("5"), set, "night")).toBe(6500);
  });

  it("warms as it dims, ending at the published range", () => {
    expect(warmDimCct([1800, 3000], 1)).toBe(3000);
    expect(warmDimCct([1800, 3000], 0)).toBe(1800);
    expect(warmDimCct([1800, 3000], 0.1)).toBeLessThan(warmDimCct([1800, 3000], 0.5));
  });

  it("balances white near the light that is on", () => {
    const warm = automaticWhiteBalance(plan.layers, scene({ a: { level: 1, cctK: null, color: null } }), "night");
    const cool = automaticWhiteBalance(plan.layers, scene({ b: { level: 1, cctK: 6500, color: null } }), "night");
    expect(warm).toBeGreaterThan(2700);
    expect(warm).toBeLessThan(cool);
  });

  it("balances for light bounced off warm surfaces once it is known", () => {
    const set = scene({ a: { level: 1, cctK: null, color: null } });
    const inLayer = (rgb: [number, number, number]) => new Map(plan.layers.map(({ index, lumens }) => [index, rgb.map((value) => value * lumens) as [number, number, number]]));
    const lamps = automaticWhiteBalance(plan.layers, set, "night");
    expect(automaticWhiteBalance(plan.layers, set, "night", new Map())).toBe(lamps);
    // White surfaces change nothing; a wood floor moves the balance toward its color.
    expect(automaticWhiteBalance(plan.layers, set, "night", inLayer([0.04, 0.04, 0.04]))).toBe(lamps);
    expect(automaticWhiteBalance(plan.layers, set, "night", inLayer([0.04, 0.03, 0.022]))).toBeLessThan(lamps - 200);
    // Zones that are off don't count, whatever they would add.
    expect(automaticWhiteBalance(plan.layers, scene({}), "night", inLayer([0.04, 0.03, 0.022]))).toBe(3400);
  });

  it("leaves chosen colors alone", () => {
    const colored = plan.layers.map((layer) => ({ ...layer, colorMode: "full-color" as const }));
    const blue = scene({ a: { level: 1, cctK: null, color: "#2040ff" }, b: { level: 1, cctK: 3000, color: null } });
    const onlyWhite = scene({ b: { level: 1, cctK: 3000, color: null } });
    expect(automaticWhiteBalance(colored, blue, "night")).toBe(automaticWhiteBalance(colored, onlyWhite, "night"));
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
