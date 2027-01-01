import { Box3, type BufferGeometry, Mesh, type MeshBasicMaterial, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { extentOf, rowOf } from "../catalog/bodies";
import { isTube } from "../catalog/forms";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { resolveProduct } from "../catalog/resolve";
import { HANGING_BAR, HANGING_TUBE } from "../catalog/testing/lines";
import { BARE_ROW, BOX_ROW, HEAD_ROW, LAMP_ROW, LEANING_BAR, LEANING_ROW, ROWS, TRIM_ROW } from "../catalog/testing/rows";
import { createCatalog, type FixtureForm, type LightFamily, type LightOption, type PrintedSize } from "../catalog/types";
import { assembleLights, LayerTable, placeFixture, type PlacedFixture, type PlacedRun } from "../light/assemble";
import { addRun, defaultChoice, updateRun } from "../model/operations";
import { TEMPLATES } from "../model/templates";
import type { LinearRun, Vec3 } from "../model/types";
import { buildScene } from "../scene/build";
import { LENS } from "../scene/elements/builder";
import { buildFixture, buildRun, disposeVisual, fixtureMaterials, type FixtureVisual } from "./fixtureMeshes";
import { LUMA } from "./flame";
import { isFire } from "./linearMeshes";

const catalog = createCatalog(GENERIC_FAMILIES);
const plans = TEMPLATES.map((template) => {
  const document = template.build(catalog);
  return assembleLights(document, buildScene(document), catalog, new LayerTable());
});
const [sample] = plans.flatMap(({ fixtures }) => fixtures).filter(({ product }) => product.option.form === "downlight");
const [run] = plans.flatMap(({ runs }) => runs).filter((placed) => !isFire(placed));
const [fire] = plans.flatMap(({ runs }) => runs).filter(isFire);

type Place = { position?: Vec3; normal?: Vec3; axis?: Vec3; front?: Vec3; finish?: string; tilt?: number; heading?: number; drop?: number; id?: string };

/** A light of any form and size, without looking for a product that has them. */
function light(form: FixtureForm, option: Partial<LightOption> = {}, place: Place = {}): PlacedFixture {
  const { position = [0.3, 2.7, -0.4], normal = [0, -1, 0], finish = "White", tilt = 0, heading = 0, drop = 0.9, id = "f1" } = place;
  return {
    ...sample,
    fixture: { ...sample.fixture, id, position, normal, tilt, heading, drop, product: { ...sample.fixture.product, finish } },
    product: { ...sample.product, option: { ...sample.product.option, form, aperture: 0.09, square: false, beamDeg: 40, ...option } },
    position: form.startsWith("pendant") ? [position[0], position[1] - drop, position[2]] : position,
    axis: place.axis ?? [0, -1, 0],
    front: place.front ?? [0, 0, 1],
  };
}

/** A light with several cells in a row, in its longest version. */
function inRow(family: LightFamily, { position = [0.3, 2.7, -0.4], normal = [0, -1, 0], tilt = 0, heading = 0, finish = "White-Black", id = "f1" }: Place = {}): PlacedFixture {
  const option = family.options[family.options.length - 1];
  const product = { ...defaultChoice(family, option), finish };
  return placeFixture({ ...sample.fixture, id, position, normal, tilt, heading, product }, resolveProduct(createCatalog([family]), product), 0);
}

/** The same light at the size a sheet prints. */
const sized = (placed: PlacedFixture, size: PrintedSize): PlacedFixture => ({ ...placed, product: { ...placed.product, family: { ...placed.product.family, size } } });

/** A glowing tube 1.2 in thick. */
const TUBE: PrintedSize = { width: 0.03048, height: 0.03048 };
const ON_WALL: Place = { position: [0, 1.6, -2], normal: [0, 0, 1], front: [0, 0, 1] };
const STANDING: Place = { position: [-1, 0.5, -1.4], normal: [0, 1, 0] };
const LIGHTS: Array<[string, PlacedFixture]> = [
  ...(["downlight", "adjustable", "wall-washer", "surface", "track"] as const).flatMap((form): Array<[string, PlacedFixture]> =>
    [0.0095, 0.036, 0.09, 0.3].flatMap((aperture) => [
      [`${form} of ${aperture} m`, light(form, { aperture })],
      [`tilted black ${form} of ${aperture} m`, light(form, { aperture, beamDeg: 15 }, { finish: "Black", tilt: 35 })],
      [`square ${form} of ${aperture} m`, light(form, { aperture, square: true }, { finish: "Trimless" })],
    ]),
  ),
  ["pendant", light("pendant-cone", {}, { finish: "Brass" })],
  ["pendant close to the ceiling", light("pendant-cone", {}, { drop: 0.1 })],
  ["globe", light("pendant-globe")],
  ["globe close to the ceiling", light("pendant-globe", {}, { drop: 0.1 })],
  ...(["pendant-cylinder", "wall-cylinder", "in-ground"] as const).flatMap((form): Array<[string, PlacedFixture]> => {
    const place: Place = form === "wall-cylinder" ? ON_WALL : form === "in-ground" ? { ...STANDING, position: [0, 0, 0.5] } : {};
    return [
      [form, light(form, {}, place)],
      [`${form} that leans`, light(form, { aims: true }, { ...place, finish: "Black", tilt: 20, heading: 70 })],
      [`square ${form}`, light(form, { square: true, hangsOn: "stem" }, { ...place, finish: "White" })],
      [`small ${form}`, light(form, { aperture: 0.03 }, { ...place, finish: "Brass" })],
      [`large ${form}`, light(form, { aperture: 0.2 }, place)],
    ];
  }),
  ["cylinder with a shade", light("pendant-shade", { shade: { width: 0.26, height: 0.164 } }, { finish: "Black" })],
  ["cylinder with a tall, narrow shade", light("pendant-shade", { shade: { width: 0.129, height: 0.194 }, hangsOn: "stem" }, { finish: "White" })],
  ["ring", light("pendant-ring", { bothWays: true })],
  ["ring close to the ceiling", light("pendant-ring", { bothWays: true }, { drop: 0.066, finish: "Black" })],
  ["large ring", sized(light("pendant-ring", { bothWays: true }), { width: 1.69, height: 0.05 })],
  ["bar", light("pendant-bar")],
  ["bar close to the ceiling", light("pendant-bar", {}, { drop: 0.09, finish: "Black" })],
  ["long, thin bar", sized(light("pendant-bar", {}, { finish: "Brass" }), { width: 3.33, height: 0.02 })],
  ...(["pendant-hoop", "pendant-loop", "pendant-tube"] as const).flatMap((form): Array<[string, PlacedFixture]> => [
    [form, sized(light(form, { span: 0.9144 }, { heading: 35, finish: "Brass" }), TUBE)],
    [`small ${form} close to the ceiling`, sized(light(form, { span: 0.4572 }, { drop: 0.3, finish: "Black" }), TUBE)],
    [`large ${form}`, sized(light(form, { span: 1.8288 }, { drop: 1.1, finish: "White" }), TUBE)],
  ]),
  ["small globe", sized(light("pendant-globe"), { width: 0.147 })],
  ["round up-and-down light", light("wall-up-down", { bothWays: true }, ON_WALL)],
  ["square up-and-down light", sized(light("wall-up-down", { bothWays: true, square: true, beamDeg: 20 }, { ...ON_WALL, finish: "Black" }), { width: 0.13, height: 0.105 })],
  ["flat up-and-down light", sized(light("wall-up-down", { bothWays: true, square: true }, ON_WALL), { width: 0.126, height: 0.043 })],
  ["glass ball on a wall", light("wall-globe", {}, ON_WALL)],
  ["large glass ball on a wall", sized(light("wall-globe", {}, { ...ON_WALL, finish: "Brass" }), { width: 0.3 })],
  ["opal glass on a wall", sized(light("wall-panel", {}, ON_WALL), { width: 0.16, height: 0.24 })],
  ["sconce", light("sconce", {}, ON_WALL)],
  ["picture light", light("picture", {}, ON_WALL)],
  ["step light", light("step", {}, ON_WALL)],
  ["step light behind an opal cover", sized(light("step", { opal: true }, ON_WALL), { width: 0.19, height: 0.19 })],
  ["table lamp", light("table-lamp", {}, STANDING)],
  ["floor lamp", light("floor-lamp", {}, { ...STANDING, position: [2, 0, 0.4] })],
  ...ROWS.flatMap((family): Array<[string, PlacedFixture]> => [
    [family.name, inRow(family)],
    [`turned, leaning ${family.name}`, inRow(family, { tilt: family.maxTilt ?? 0, heading: 30, finish: "Brass" })],
  ]),
];

type Part = { mesh: Mesh<BufferGeometry>; corner(i: number): Vector3; normal(i: number): Vector3; triangles: Array<[number, number, number]> };

function partsOf({ group }: { group: FixtureVisual["group"] }): Part[] {
  group.updateMatrixWorld(true);
  const parts: Part[] = [];
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const mesh = object as Mesh<BufferGeometry>;
    const { position, normal } = mesh.geometry.attributes;
    const index = mesh.geometry.index!;
    parts.push({
      mesh,
      corner: (i) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld),
      normal: (i) => new Vector3().fromBufferAttribute(normal, i).transformDirection(mesh.matrixWorld),
      triangles: Array.from({ length: index.count / 3 }, (_, t) => [index.getX(t * 3), index.getX(t * 3 + 1), index.getX(t * 3 + 2)]),
    });
  });
  return parts;
}

const trianglesOf = (parts: Part[]) => parts.reduce((sum, { triangles }) => sum + triangles.length, 0);

/** Triangles whose corners go around the wrong way for the side they are seen from. */
function insideOut({ corner, normal, triangles }: Part) {
  return triangles.filter(([a, b, c]) => {
    const [p, q, r] = [corner(a), corner(b), corner(c)];
    const face = q.sub(p).cross(r.sub(p));
    return face.dot(normal(a).add(normal(b)).add(normal(c))) < -1e-10;
  }).length;
}

describe("fixtures", () => {
  it.each(LIGHTS)("shows the outside of every part of a %s, with real numbers", (_, placed) => {
    const visual = buildFixture(placed);
    for (const part of partsOf(visual)) {
      expect(part.triangles.length).toBeGreaterThan(0);
      for (const name of ["position", "normal", "uv"]) expect(part.mesh.geometry.getAttribute(name).array.every(Number.isFinite)).toBe(true);
      expect(insideOut(part)).toBe(0);
    }
    disposeVisual(visual.group);
  });

  it.each(LIGHTS)("keeps a %s light to draw", (_, placed) => {
    const parts = partsOf(buildFixture(placed));
    const recessed = ["downlight", "adjustable", "wall-washer"].includes(placed.product.option.form);
    expect(trianglesOf(parts)).toBeLessThan(recessed ? 2700 : 6300);
    expect(parts.length).toBeLessThanOrEqual(8);
  });

  it("leaves lenses, their areas and the holes in the ceiling as they were", () => {
    const r = 0.045;
    const round = buildFixture(light("downlight"));
    expect(round.lensArea).toBeCloseTo(Math.PI * (0.66 * r) ** 2, 10);
    expect(round.hole).toEqual({ x: 0.3, y: 2.7, z: -0.4, radius: r + 0.003, square: false, turn: 0 });
    const square = buildFixture(light("wall-washer", { square: true }));
    expect(square.lensArea).toBeCloseTo((2 * 0.66 * r) ** 2, 10);
    expect(square.hole?.square).toBe(true);
    const lens = partsOf(round).find(({ mesh }) => mesh === round.lens)!;
    const box = lens.triangles.flat().map((i) => lens.corner(i));
    expect(Math.max(...box.map(({ x }) => x)) - 0.3).toBeCloseTo(0.66 * r, 3);
    // Up in the ceiling, as deep as before.
    for (const { y } of box) expect(y).toBeCloseTo(2.7 + 1.7 * r - 0.002, 6);
    expect(buildFixture(light("downlight", {}, ON_WALL)).hole).toBeNull();
  });

  it("shows no lens brighter than its lumens, and shades as bright on average", () => {
    for (const [, placed] of LIGHTS) {
      const visual = buildFixture(placed);
      const { color } = visual.lens!.geometry.attributes;
      let most = 0;
      for (let i = 0; i < color.count; i += 1) most = Math.max(most, color.getX(i));
      // A tube is as bright as its lumens make it along its whole length, and darker only at its ends.
      if (visual.diffuse && !isTube(placed.product.option)) expect(most).toBeGreaterThan(1);
      else expect(most).toBe(1);
      if (placed.product.option.form !== "table-lamp") continue;
      // Over the cloth alone, in rows from rim to rim, without the bulb inside.
      const { uv, position } = visual.lens!.geometry.attributes;
      const rows = new Map<number, number>();
      for (let i = 0; i < uv.count; i += 1) if (Math.hypot(position.getX(i), position.getZ(i)) > 0.1) rows.set(uv.getY(i), color.getX(i));
      expect([...rows.values()].reduce((sum, share) => sum + share, 0) / rows.size).toBeCloseTo(1, 1);
    }
  });

  it("dims the inside of a lamp along with its lens", () => {
    const { group, lens } = buildFixture(light("downlight"));
    const reflectors = fixtureMaterials().filter(({ emissive }) => emissive === (lens!.material as MeshBasicMaterial).color);
    expect(reflectors).toHaveLength(1);
    disposeVisual(group);
    expect(fixtureMaterials()).not.toContain(reflectors[0]);
  });

  it("draws the same light twice from one set of shapes, which outlive both", () => {
    const [a, b] = [partsOf(buildFixture(light("downlight"))), partsOf(buildFixture(light("downlight", {}, { id: "f2" })))];
    expect(b.map(({ mesh }) => mesh.geometry)).toEqual(a.map(({ mesh }) => mesh.geometry));
    let freed = 0;
    a[0].mesh.geometry.addEventListener("dispose", () => (freed += 1));
    disposeVisual(buildFixture(light("downlight")).group);
    expect(freed).toBe(0);
  });

  it("draws rings and upright tubes as large as they are sold, in one piece with their cables, glowing with their lumens", () => {
    for (const [name, placed] of LIGHTS.filter(([, { product: { option } }]) => isTube(option))) {
      const visual = buildFixture(placed);
      const parts = partsOf(visual);
      const box = new Box3();
      visual.group.traverse((object) => object instanceof Mesh && box.expandByObject(object, true));
      const [x, y, z] = placed.position;
      const span = placed.product.option.span!;
      const { below, radius } = extentOf(placed.product);
      const form = placed.product.option.form;
      const wide = Math.max(box.max.x - x, x - box.min.x, box.max.z - z, z - box.min.z);
      // Its canopy can be wider than a tube, and its clasps are a little thicker.
      if (form === "pendant-hoop") expect(wide, name).toBeCloseTo(span / 2, 2);
      if (form === "pendant-tube") expect(wide, name).toBeCloseTo(0.054, 2);
      if (form === "pendant-loop") {
        const [fx, , fz] = placed.front;
        const out = Math.max(...parts.filter(({ mesh }) => mesh === visual.lens).flatMap(({ triangles, corner }) => triangles.flat().map((i) => Math.abs((corner(i).x - x) * fx + (corner(i).z - z) * fz))));
        expect(out, name).toBeCloseTo(span / 2, 2);
      }
      expect(radius, name).toBeLessThanOrEqual(span / 2);
      expect(y - box.min.y, name).toBeCloseTo(below, 2);
      // Up to the ceiling, and not through it.
      expect(box.max.y, name).toBeLessThanOrEqual(placed.fixture.position[1] + 1e-6);
      expect(box.max.y, name).toBeGreaterThan(placed.fixture.position[1] - 0.001);
      const [lens] = parts.filter(({ mesh }) => mesh === visual.lens);
      const { color } = visual.lens!.geometry.attributes;
      let glow = 0;
      for (const [a, b, c] of lens.triangles) {
        const area = lens.corner(b).sub(lens.corner(a)).cross(lens.corner(c).sub(lens.corner(a))).length() / 2;
        glow += (area / 3) * (color.getX(a) + color.getX(b) + color.getX(c));
      }
      // Clasps hide a little of a ring.
      const hidden = form === "pendant-tube" ? 0 : (form === "pendant-hoop" ? 3 : 1) * 0.038 * Math.PI * TUBE.width!;
      expect(Math.abs(visual.lensArea / (glow - hidden) - 1), name).toBeLessThan(0.015);
      disposeVisual(visual.group);
    }
  });

  describe("with several cells in a row", () => {
    const boxOf = (visual: FixtureVisual) => {
      visual.group.updateMatrixWorld(true);
      const box = new Box3();
      visual.group.traverse((object) => object instanceof Mesh && box.expandByObject(object, true));
      return box;
    };

    it("is as long and wide as it is sold, its long side across the way it faces", () => {
      for (const family of [TRIM_ROW, BARE_ROW, BOX_ROW, HEAD_ROW]) {
        const placed = inRow(family);
        const row = rowOf(placed.product)!;
        const box = boxOf(buildFixture(placed)).getSize(new Vector3());
        // It faces north, so its long side runs from west to east.
        // Plaster covers the edge around a trimless one.
        const edge = row.bare ? 0.0072 : 0;
        expect(box.x, family.id).toBeCloseTo(row.length + edge, 3);
        expect(box.z, family.id).toBeCloseTo((row.kind === "heads" ? row.across : row.width) + edge, 3);
        const turned = boxOf(buildFixture(inRow(family, { heading: 90 }))).getSize(new Vector3());
        expect(turned.z, family.id).toBeCloseTo(row.length + edge, 3);
      }
    });

    it("has one round lens for every cell, all in the one part that glows", () => {
      for (const [name, placed] of LIGHTS.filter(([, { product }]) => rowOf(product))) {
        const { places } = rowOf(placed.product)!;
        const visual = buildFixture(placed);
        const [lens] = partsOf(visual).filter(({ mesh }) => mesh === visual.lens);
        const area = lens.triangles.reduce((sum, [a, b, c]) => sum + lens.corner(b).sub(lens.corner(a)).cross(lens.corner(c).sub(lens.corner(a))).length() / 2, 0);
        // A circle with few corners is a little smaller than a round one.
        expect(area / visual.lensArea, name).toBeGreaterThan(0.95);
        expect(area / visual.lensArea, name).toBeLessThan(1.0001);
        // Every lens starts at its own middle, where it is as bright as the light is.
        const { uv } = visual.lens!.geometry.attributes;
        const middles = new Set(Array.from({ length: uv.count }, (_, i) => i).filter((i) => uv.getY(i) === 0).map((i) => lens.corner(i).toArray().map((value) => value.toFixed(4)).join()));
        expect(middles.size, name).toBe(places.length);
        const middle = new Box3().setFromPoints(lens.triangles.flat().map((i) => lens.corner(i))).getCenter(new Vector3());
        const aside = new Vector3(...placed.position).sub(middle).projectOnPlane(new Vector3(...placed.axis)).dot(new Vector3().crossVectors(new Vector3(...placed.front), new Vector3(0, 1, 0)));
        expect(Math.abs(aside), name).toBeLessThan(0.0005);
        disposeVisual(visual.group);
      }
    });

    it("opens the ceiling as far as its trim, which covers the edge", () => {
      const row = rowOf(inRow(TRIM_ROW).product)!;
      const { hole } = buildFixture(inRow(TRIM_ROW, { heading: 90 }));
      expect(hole).toMatchObject({ x: 0.3, y: 2.7, z: -0.4, square: true });
      expect(hole!.radius).toBeLessThan(row.width / 2);
      expect(hole!.radius).toBeGreaterThan(row.width / 2 - row.rim);
      expect(hole!.radius + hole!.long!).toBeLessThan(row.length / 2);
      expect(hole!.turn).toBeCloseTo(Math.PI / 2, 9);
      expect(buildFixture(inRow(BOX_ROW)).hole).toBeNull();
    });

    it("leans around its long side, inside of its opening or below its plate", () => {
      for (const family of [LEANING_ROW, LAMP_ROW, HEAD_ROW, LEANING_BAR]) {
        const tilt = family.maxTilt!;
        const [straight, leaning] = [buildFixture(inRow(family)), buildFixture(inRow(family, { tilt }))];
        const facing = ({ group, lens }: FixtureVisual) => {
          group.updateMatrixWorld(true);
          return new Vector3().fromBufferAttribute(lens!.geometry.attributes.normal, 0).transformDirection(lens!.matrixWorld);
        };
        expect(facing(straight).y, family.id).toBeCloseTo(-1, 6);
        // Toward the way it faces, which is north here. A lens deep in a cylinder turns only so far.
        expect((Math.asin(-facing(leaning).z) * 180) / Math.PI, family.id).toBeCloseTo(Math.min(tilt, family === HEAD_ROW ? 28 : 90), 4);
        expect(facing(leaning).x, family.id).toBeCloseTo(0, 6);
        // What is built in never comes out of the ceiling.
        if (family === LEANING_ROW || family === LAMP_ROW) expect(boxOf(leaning).min.y, family.id).toBeGreaterThan(2.7 - 0.0021);
        expect(boxOf(leaning).getSize(new Vector3()).x, family.id).toBeCloseTo(boxOf(straight).getSize(new Vector3()).x, 3);
      }
    });
  });

  it("leaves only a thin rim around a trimless light", () => {
    const width = (placed: PlacedFixture) => {
      const [trim] = partsOf(buildFixture(placed));
      trim.mesh.geometry.computeBoundingBox();
      return trim.mesh.geometry.boundingBox!.max.x - 0.045;
    };
    expect(width(light("downlight"))).toBeGreaterThan(0.01);
    expect(width(light("downlight", {}, { finish: "Trimless" }))).toBeLessThan(0.005);
  });
});

describe("linear lights", () => {
  it("frees what belongs to one strip", () => {
    const { group, lens } = buildRun(run);
    let freed = 0;
    for (const item of [lens.geometry, lens.material]) item.addEventListener("dispose", () => (freed += 1));
    disposeVisual(group);
    expect(freed).toBe(2);
  });

  it("shows the outside of every channel", () => {
    for (const placed of plans.flatMap(({ runs }) => runs)) {
      const visual = buildRun(placed);
      for (const part of partsOf(visual)) if (part.mesh !== visual.lens) expect(insideOut(part)).toBe(0);
      disposeVisual(visual.group);
    }
  });

  it("lies flat against the shelf, however its light is aimed", () => {
    const start: Vec3 = [-0.5, 1.4 - LENS, -1];
    const end: Vec3 = [0.5, 1.4 - LENS, -1];
    for (const lean of [0, -0.45, 0.3]) {
      const l = Math.hypot(1, lean);
      const slot = run.slot ?? plans.flatMap(({ runs }) => runs).find((placed) => placed.slot)!.slot;
      const placed: PlacedRun = { ...run, slot, start, end, litStart: start, litEnd: end, length: 1, litLength: 1, axis: [0, -1 / l, lean / l] };
      const visual = buildRun(placed);
      const heights = partsOf(visual).filter(({ mesh }) => mesh !== visual.lens).flatMap(({ triangles, corner }) => triangles.flat().map((i) => corner(i).y));
      expect(Math.max(...heights)).toBeGreaterThan(1.4 - 0.0008);
      expect(Math.max(...heights)).toBeLessThan(1.4);
      expect(Math.min(...heights)).toBeGreaterThan(1.4 - LENS - 0.006);
      disposeVisual(visual.group);
    }
  });

  it("shows a dark joint above a channel in millwork, and sides that hide the edge of its lens", () => {
    const inShelf = plans.flatMap(({ runs }) => runs).find((placed) => placed.slot && !isFire(placed))!;
    const visual = buildRun(inShelf);
    const lens = visual.lens.localToWorld(new Vector3().fromBufferAttribute(visual.lens.geometry.attributes.position, 0));
    const facing = new Vector3(...inShelf.axis).normalize();
    for (const { mesh } of partsOf(visual).filter((part) => part.mesh !== visual.lens)) {
      const { position, color } = mesh.geometry.attributes;
      const shades = Array.from({ length: color.count }, (_, i) => color.getX(i));
      expect(color.count).toBe(position.count);
      expect(Math.min(...shades)).toBeGreaterThan(0);
      expect(Math.min(...shades)).toBeLessThan(0.15);
      expect(Math.max(...shades)).toBeLessThanOrEqual(1);
      const corners = Array.from({ length: position.count }, (_, i) => mesh.localToWorld(new Vector3().fromBufferAttribute(position, i)).sub(lens).dot(facing));
      expect(Math.max(...corners)).toBeGreaterThan(0.0003);
      expect(Math.max(...corners)).toBeLessThan(0.001);
    }
    disposeVisual(visual.group);
  });

  describe("on cables", () => {
    const own = createCatalog([HANGING_BAR, HANGING_TUBE]);
    const room = { ...TEMPLATES.find(({ id }) => id === "empty")!.build(catalog), runs: [] };
    const line = (family: LightFamily, length = 2, change: Partial<LinearRun> = {}) => {
      const { document, id } = addRun(room, { product: defaultChoice(family), start: [0.2, 1.6, -length / 2], end: [0.2, 1.6, length / 2], normal: [0, -1, 0] });
      const changed = updateRun(document, id, change);
      return assembleLights(changed, buildScene(changed), own, new LayerTable()).runs[0];
    };
    const boxOf = (parts: Mesh[]) => parts.reduce((box, mesh) => box.expandByObject(mesh, true), new Box3());

    it("reaches from its lower edge to the ceiling, and no farther", () => {
      const ceiling = room.room.height;
      for (const [family, low] of [[HANGING_BAR, 1.6 - 0.0009], [HANGING_TUBE, 1.6 - 0.02]] as const) {
        const visual = buildRun(line(family));
        visual.group.updateMatrixWorld(true);
        const { min, max } = boxOf(partsOf(visual).map(({ mesh }) => mesh));
        expect(min.y).toBeLessThanOrEqual(low);
        expect(min.y).toBeGreaterThan(low - 0.003);
        expect(max.y).toBeLessThanOrEqual(ceiling + 1e-6);
        expect(max.y).toBeGreaterThan(ceiling - 0.001);
        expect(Math.max(-min.z, max.z)).toBeCloseTo(1, 2);
        expect(Math.max(0.2 - min.x, max.x - 0.2)).toBeLessThan(0.06);
        for (const part of partsOf(visual).filter(({ mesh }) => mesh !== visual.lens || family === HANGING_TUBE)) expect(insideOut(part), `${family.id} ${part.mesh.name}`).toBe(0);
        disposeVisual(visual.group);
      }
    });

    it("has a cable from every grip to its canopy, in one piece", () => {
      const placed = line(HANGING_BAR, 2.6);
      const visual = buildRun(placed);
      visual.group.updateMatrixWorld(true);
      const steel = partsOf(visual).filter(({ mesh }) => /steel/.test((mesh.material as { name: string }).name));
      expect(steel).toHaveLength(1);
      expect(placed.cables).toHaveLength(3);
      const { position } = steel[0].mesh.geometry.attributes;
      const heights = placed.cables!.map(({ foot }) => {
        const own = Array.from({ length: position.count }, (_, i) => steel[0].corner(i)).filter(({ z }) => Math.abs(z - foot[2]) < 0.01);
        return [Math.min(...own.map(({ y }) => y)) - foot[1], room.room.height - Math.max(...own.map(({ y }) => y))];
      });
      for (const [below, above] of heights) {
        // Into the grip, and up into the canopy.
        expect(below).toBeLessThan(0.0102);
        expect(above).toBeLessThan(0.036);
      }
      disposeVisual(visual.group);
    });

    it("glows with as much light as the product gives, whatever covers its ends", () => {
      for (const [length, change] of [[2, {}], [0.4, {}], [2, { led: "start", ledLength: 0.9 }]] as Array<[number, Partial<LinearRun>]>) {
        const placed = line(HANGING_TUBE, length, change);
        const visual = buildRun(placed);
        visual.group.updateMatrixWorld(true);
        const [lens] = partsOf(visual).filter(({ mesh }) => mesh === visual.lens);
        const { color } = visual.lens.geometry.attributes;
        let glow = 0;
        for (const [a, b, c] of lens.triangles) {
          const area = lens.corner(b).sub(lens.corner(a)).cross(lens.corner(c).sub(lens.corner(a))).length() / 2;
          glow += (area / 3) * (color.getX(a) + color.getX(b) + color.getX(c));
        }
        const collars = placed.cables!.length * 0.012 * Math.PI * 0.04;
        expect((visual.glowWidth! * placed.litLength) / (glow - collars), `${length} m`).toBeCloseTo(1, 1);
        expect(Math.abs((visual.glowWidth! * placed.litLength) / (glow - collars) - 1)).toBeLessThan(0.012);
        // Lit only where there are LEDs.
        const { min, max } = boxOf([visual.lens]);
        expect(min.z).toBeGreaterThanOrEqual(Math.min(placed.litStart[2], placed.litEnd[2]) - 1e-6);
        expect(max.z).toBeLessThanOrEqual(Math.max(placed.litStart[2], placed.litEnd[2]) + 1e-6);
        disposeVisual(visual.group);
      }
    });
  });

  it("burns with as much light as the product gives, from every side", () => {
    const visual = buildRun(fire);
    const { position, color } = visual.lens.geometry.attributes;
    const [lens] = partsOf(visual).filter(({ mesh }) => mesh === visual.lens);
    let glow = 0;
    for (const [a, b, c] of lens.triangles) {
      const area = lens.corner(b).sub(lens.corner(a)).cross(lens.corner(c).sub(lens.corner(a))).length() / 2;
      for (const i of [a, b, c]) for (const k of [0, 1, 2]) glow += (area / 3) * LUMA[k] * color.getComponent(i, k);
    }
    // Both sides of every tongue, against one side of the strip that stands for them.
    expect(visual.glowWidth! * fire.litLength).toBeCloseTo(glow * 2, 6);
    let high = 0;
    for (let i = 0; i < position.count; i += 1) high = Math.max(high, position.getY(i));
    expect(high).toBeGreaterThan(0.08);
    expect(high).toBeLessThanOrEqual(0.2);
    expect(trianglesOf([lens])).toBeLessThan(8000);
    expect([...buildRun(fire).lens.geometry.attributes.position.array]).toEqual([...position.array]);
    expect(buildRun(run).glowWidth).toBeUndefined();
  });
});
