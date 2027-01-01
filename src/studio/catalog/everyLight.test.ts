import { Box3, Mesh, Vector3, type BufferGeometry, type Object3D } from "three";
import { describe, expect, it } from "vitest";
import { buildFixture, buildRun, disposeVisual } from "../engine/fixtureMeshes";
import { buildLightsFile } from "../export/lightsFile";
import { kitInput } from "../export/testRoom";
import { assembleLights, dropOf, LayerTable, openingFaces, placeFixture, type PlacedFixture } from "../light/assemble";
import { addFixtures, addRun, defaultChoice, updateRun } from "../model/operations";
import { CHANNEL_LIFT, placeFixtureAt } from "../model/placement";
import { TEMPLATES } from "../model/templates";
import type { Fixture, ProductChoice, StudioDocument, Vec3 } from "../model/types";
import { fixtureSchedule } from "../report";
import { buildScene } from "../scene/build";
import { studioCatalog } from ".";
import { barOf, bezelOf, cylinderOf, depthOf, extentOf, globeOf, halfHeightOf, headOf, panelOf, plateOf, railOf, reachOf, ringOf, rowOf, shadeOf, shortestDrop, TRACK, tubeOf } from "./bodies";
import { FORMS, isHangingLine } from "./forms";
import { holdersFor } from "./lamps";
import { resolveProduct } from "./resolve";
import { isLinear, type FixtureForm, type LightFamily } from "./types";

/** Every light the app offers, in an empty room: placed by a click, lit, drawn, listed and exported. */
const catalog = studioCatalog();
const empty = TEMPLATES.find(({ id }) => id === "empty")!.build(catalog);
/** Wide enough for the largest ring. */
const room: StudioDocument = { ...empty, fixtures: [], runs: [], elements: [], room: { ...empty.room, width: 7, depth: 6.5 } };
const { width, depth, height } = room.room;

const CLICKS: Record<Fixture["mount"], { point: Vec3; normal: Vec3 }> = {
  ceiling: { point: [0.4, height, 0.3], normal: [0, -1, 0] },
  pendant: { point: [0.4, height, 0.3], normal: [0, -1, 0] },
  wall: { point: [0.4, 1.6, -depth / 2], normal: [0, 0, 1] },
  floor: { point: [0.4, 0, 0.3], normal: [0, 1, 0] },
};

/** All choices of one family: each version, and each lamp in everything it goes into. */
function choicesOf(family: LightFamily): ProductChoice[] {
  return family.options
    .filter((option) => !isLinear(option))
    .flatMap((option) => {
      const choice = defaultChoice(family, option);
      return family.lamp ? holdersFor(option).map((familyId) => ({ ...choice, holder: { familyId, finish: catalog.get(familyId)!.finishes[0] } })) : [choice];
    });
}

function placed(product: ProductChoice): PlacedFixture {
  const { family, option } = resolveProduct(catalog, product);
  const at = placeFixtureAt(room, family, option, product, CLICKS[FORMS[option.form].mount])!;
  expect(at, option.id).not.toBeNull();
  const { guides: _guides, ...rest } = at;
  const { document, ids } = addFixtures(room, [{ ...rest, zoneId: room.zones[0].id }]);
  return placeFixture(document.fixtures.find(({ id }) => id === ids[0])!, resolveProduct(catalog, product), 0);
}

const lights = catalog.families.filter(({ options }) => options.some((option) => !isLinear(option)));
const everyone = lights.flatMap((family) => choicesOf(family).map(placed));
const of = (family: LightFamily) => everyone.filter(({ fixture }) => fixture.product.familyId === family.id);

/** Their light comes from the middle of what glows. */
const AROUND_ITS_LIGHT: FixtureForm[] = ["table-lamp", "floor-lamp", "pendant-globe", "pendant-ring", "pendant-hoop", "pendant-loop", "pendant-tube", "sconce", "wall-globe", "wall-up-down"];

const boxOf = (light: PlacedFixture) => {
  const { group, lens } = buildFixture(light);
  group.updateMatrixWorld(true);
  const box = new Box3();
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const { position, normal } = (object as Mesh<BufferGeometry>).geometry.attributes;
    expect(position.array.every(Number.isFinite) && normal.array.every(Number.isFinite), light.product.option.id).toBe(true);
    box.expandByObject(object, true);
  });
  const glowing = new Box3().setFromObject(lens!, true);
  disposeVisual(group);
  return { box, middle: glowing.getCenter(new Vector3()), glows: glowing.getSize(new Vector3()), size: box.getSize(new Vector3()) };
};

describe("every light in the catalog", () => {
  it.each(lights.map((family) => [family.id, family] as const))("%s: places every version with its light in the open", (_, family) => {
    for (const { fixture, product, position, axis } of of(family)) {
      const { id, form } = product.option;
      expect(product.option.id).toBe(fixture.product.optionId);
      expect(fixture.mount, id).toBe(FORMS[form].mount);
      const [x, y, z] = position;
      // Clear of the ceiling, the floor and the walls. Recessed lights shine from just below their opening.
      expect(y, id).toBeLessThan(height - 0.004);
      expect(y, id).toBeGreaterThan(0.004);
      expect(width / 2 - Math.abs(x), id).toBeGreaterThan(0.004);
      expect(depth / 2 - Math.abs(z), id).toBeGreaterThan(0.004);
      expect(Math.hypot(...axis), id).toBeCloseTo(1, 6);
      if (fixture.mount === "pendant") {
        // High enough to walk under, or as high as something this tall can hang.
        const { above, below } = extentOf(product);
        const wanted = Math.min(2.1, height - shortestDrop(product) - below);
        const hangs = height - dropOf(fixture, product) - below;
        const { stems } = product.option;
        // A stem that isn't cut to length is one of the listed ones, the closest.
        if (stems) {
          const edges = stems.lengths.map((length) => height - length - above - below);
          expect(Math.min(...edges.map((edge) => Math.abs(edge - hangs))), id).toBeLessThan(0.001);
          expect(Math.abs(hangs - wanted), id).toBeLessThan(Math.min(...edges.filter((edge) => edge > 0).map((edge) => Math.abs(edge - wanted))) + 0.02);
        } else expect(hangs, id).toBeCloseTo(wanted, 1);
      }
    }
  });

  it.each(lights.map((family) => [family.id, family] as const))("%s: draws every version at its size, with the light at its lens", (_, family) => {
    for (const light of of(family)) {
      const { product, position, fixture, axis } = light;
      const { id, form } = product.option;
      const { box, middle, size } = boxOf(light);
      const { builtIn, mount } = FORMS[form];
      // Nothing goes through what it is mounted on. Recessed lights do, that is what recessed means.
      if (mount === "pendant" || (mount === "ceiling" && !builtIn)) expect(box.max.y, id).toBeLessThan(height + 0.0005);
      if (mount === "wall") {
        expect(box.min.z, id).toBeGreaterThan(-depth / 2 - 0.0005);
        // No larger than the sizes that keep it out of corners and ceilings. Those leave a centimeter for knobs.
        const [px, py] = fixture.position;
        expect(Math.max(box.max.x - px, px - box.min.x), id).toBeLessThan(reachOf(product) + 0.004);
        expect(Math.max(box.max.y - py, py - box.min.y), id).toBeLessThan(halfHeightOf(product) + 0.004);
        expect(box.max.z + depth / 2, id).toBeLessThan(depthOf(product) + 0.004);
      }
      if (mount === "floor") expect(box.min.y, id).toBeGreaterThan(-0.0005);
      const out = new Vector3(...position).sub(middle);
      if (!AROUND_ITS_LIGHT.includes(form)) {
        // In front of its lens, and not beside it.
        const ahead = out.dot(new Vector3(...openingFaces(light)));
        expect(ahead, id).toBeGreaterThan(-0.002);
        expect(ahead, id).toBeLessThan(0.36);
      }
      const { size: printed } = product.family;
      const across = Math.max(size.x, size.z);
      const near = (value: number, wanted: number) => expect(Math.abs(value - wanted), `${id}: ${value} for ${wanted}`).toBeLessThan(0.004);
      const row = rowOf(product);
      if (row) {
        // As long as the sheet says, or as the version is, with its light in the middle of what glows.
        near(row.length, product.option.span ?? printed!.width!);
        // What a recessed light has above the ceiling isn't drawn.
        if (printed?.height) near(row.height, builtIn ? 0 : printed.height);
        const wide = row.kind === "heads" ? Math.max(row.width, row.across) : row.width;
        // Plaster covers the edge around a trimless one.
        const edge = row.bare ? 0.007 : 0;
        near(across, form === "track" ? railOf(row) + 0.006 : row.length + edge);
        if (fixture.tilt === 0) near(Math.min(size.x, size.z), form === "track" ? Math.max(wide, TRACK.width) : wide + edge);
        if (mount === "ceiling" && !builtIn) near(size.y, row.height + (form === "track" ? TRACK.height : 0));
        const aside = new Vector3(...openingFaces(light)).cross(new Vector3(...light.front)).normalize();
        expect(Math.abs(out.dot(aside)), id).toBeLessThan(0.001);
        continue;
      }
      switch (form) {
        case "surface":
        case "pendant-cylinder": {
          const { radius, height: long, swings } = cylinderOf(product);
          if (printed?.width) near(radius * 2, printed.width);
          // A lower part that glows is as wide as the rest, and as high as printed.
          if (printed?.diffuser) near(boxOf(light).glows.y, printed.diffuser + 0.004);
          if (printed?.height) near(long, printed.height);
          if (swings || fixture.tilt > 0) break;
          near(across, mount === "pendant" ? Math.max(radius * 2, 0.108 + 0.002) : radius * 2);
          if (mount === "ceiling") near(size.y, long);
          break;
        }
        case "pendant-shade":
          near(across, shadeOf(product).radius * 2 + 0.0016);
          break;
        case "wall-cylinder": {
          const { radius, height: long } = cylinderOf(product);
          if (printed?.width) near(radius * 2, printed.width);
          near(size.y, long);
          near(box.max.z + depth / 2, 0.022 + radius * 2);
          break;
        }
        case "wall-up-down": {
          const { radius, height: long } = cylinderOf(product);
          if (printed?.width) near(radius * 2, printed.width);
          if (printed?.height) near(long, printed.height);
          near(size.x, radius * 2);
          near(size.y, long);
          break;
        }
        case "pendant-ring":
          near(across, ringOf(product).radius * 2);
          if (printed?.width) near(across, printed.width);
          break;
        case "ceiling-ring": {
          near(across, product.option.span!);
          // Level with the drywall, as far as that can be shown without a slot in it.
          expect(box.min.y, id).toBeGreaterThan(height - 0.0025);
          expect(box.max.y, id).toBeLessThan(height);
          break;
        }
        case "pendant-hoop":
        case "pendant-loop": {
          // As wide as it is called, with the clasps and the plate on the ceiling.
          const { span } = product.option;
          expect(across, id).toBeGreaterThan(span! - 0.003);
          expect(across, id).toBeLessThan(span! + 0.004);
          near(tubeOf(product).radius * 2, printed!.width!);
          break;
        }
        case "pendant-tube": {
          const { min, max } = boxOf(light).box;
          near(max.x - min.x, 0.108);
          near(height - dropOf(fixture, product) + product.option.span! / 2 - min.y, product.option.span!);
          near(tubeOf(product).radius * 2, printed!.width!);
          break;
        }
        case "pendant-bar": {
          const { length } = barOf(product);
          near(across, length);
          if (printed?.width) near(across, printed.width);
          if (printed?.height) near(barOf(product).thick, printed.height);
          break;
        }
        case "pendant-globe":
        case "wall-globe":
          near(size.x, globeOf(product).radius * 2);
          if (printed?.width) near(size.x, printed.width);
          break;
        case "wall-panel": {
          const { width: wide, height: high } = panelOf(product);
          near(size.x, wide);
          near(size.y, high);
          break;
        }
        case "track":
          expect(size.y, id).toBeGreaterThan(headOf(product).radius);
          break;
        case "step": {
          const { width: wide, height: high, bare } = plateOf(product);
          expect(size.x, id).toBeLessThan(wide + 0.002);
          if (!bare) near(size.y, high);
          break;
        }
        case "in-ground":
          near(across, bezelOf(product).radius * 2);
          break;
        default:
      }
      // One that leans has an edge that is lower than the end of its axis.
      if (mount === "pendant" && fixture.tilt === 0) near(box.min.y, height - dropOf(fixture, product) - extentOf(product).below);
      expect(axis.every(Number.isFinite), id).toBe(true);
    }
  });

  it("lists every one in the schedule and in the export", () => {
    const document: StudioDocument = { ...room, fixtures: everyone.map(({ fixture }) => fixture) };
    const { rows, quantity } = fixtureSchedule(document, buildScene(document), catalog);
    expect(quantity).toBe(everyone.length);
    const row = new Map(rows.flatMap((item) => item.fixtureIds.map((id) => [id, item] as const)));
    const file = buildLightsFile(kitInput(document, catalog));
    const entry = new Map(file.fixtures.map((item) => [item.id, item]));
    for (const { fixture, product, position } of everyone) {
      const { id, form } = product.option;
      expect(row.get(fixture.id)?.mounting, id).toBeTruthy();
      const out = entry.get(`fixture/${fixture.id}`)!;
      expect(out.form, id).toBe(form);
      out.position.forEach((value, i) => expect(value, id).toBeCloseTo(position[i], 4));
      expect([out.lumens, out.watts, out.candela, out.spreadDeg, out.radius, ...out.axis, ...out.front].every(Number.isFinite), id).toBe(true);
    }
  });
});

/** One of each way a line of light is made: by record, size and how its light comes out. */
const lines = [...new Map(catalog.families.flatMap((family) => family.options.filter((option) => isLinear(option)).map((option) => [`${family.libraryId ?? family.id} ${option.distribution} ${option.hangsOn}`, { family, option }] as const))).values()];

describe("every line of light in the catalog", () => {
  /** The same line on the ceiling, on a wall and on the floor. */
  const PLACES: Array<{ start: Vec3; end: Vec3; normal: Vec3 }> = [
    { start: [-0.8, height - CHANNEL_LIFT, 0.3], end: [0.8, height - CHANNEL_LIFT, 0.3], normal: [0, -1, 0] },
    { start: [0.4, 0.5, -depth / 2 + CHANNEL_LIFT], end: [0.4, 2.1, -depth / 2 + CHANNEL_LIFT], normal: [0, 0, 1] },
    { start: [-0.8, CHANNEL_LIFT, 0.3], end: [0.8, CHANNEL_LIFT, 0.3], normal: [0, 1, 0] },
  ];

  it.each(lines.filter(({ option }) => !isHangingLine(option)).map((line) => [line.option.id, line] as const))("%s: sits on its surface, or in it", (_, { family, option }) => {
    for (const place of PLACES) {
      for (const roll of [0, 25, -90]) {
        const { document, id } = addRun(room, { product: defaultChoice(family, option), ...place });
        const placed = assembleLights(updateRun(document, id, { roll }), buildScene(room), catalog, new LayerTable()).runs[0];
        const { group, lens } = buildRun(placed);
        group.updateMatrixWorld(true);
        /** How far from the surface the nearest and the farthest corner of a part are. */
        const reach = (meshes: Object3D[]) => {
          let [low, high] = [Infinity, -Infinity];
          const corner = new Vector3();
          for (const mesh of meshes) {
            if (!(mesh instanceof Mesh)) continue;
            const { position } = (mesh as Mesh<BufferGeometry>).geometry.attributes;
            for (let i = 0; i < position.count; i += 1) {
              const at = mesh.localToWorld(corner.fromBufferAttribute(position, i)).toArray();
              const off = at.reduce((sum, value, axis) => sum + (value - place.start[axis]) * place.normal[axis], CHANNEL_LIFT);
              low = Math.min(low, off);
              high = Math.max(high, off);
            }
          }
          return { low, high };
        };
        const body = reach(group.children);
        const light = reach([lens]);
        expect(light.low, `${roll}°: its light is in the open`).toBeGreaterThan(0.0005);
        if (family.flush) {
          if (roll === 0) expect(body.high, "level with the surface").toBeLessThan(0.003);
        } else {
          // Touches the surface, and doesn't float in front of it either.
          expect(body.low, `${roll}°: ends at its surface`).toBeGreaterThan(-0.0005);
          expect(body.low, `${roll}°: is held by its surface`).toBeLessThan(0.0015);
        }
        disposeVisual(group);
      }
    }
  });
});
