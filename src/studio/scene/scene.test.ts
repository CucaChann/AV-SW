import { describe, expect, it } from "vitest";
import type { Element, Room, WallId } from "../model/types";
import { buildBvh, closestHit, HIT } from "../light/bvh";
import { buildSurfaces } from "../light/surfaces";
import { buildScene, SceneBuilder } from "./build";
import { ELEMENTS, getElementDefinition } from "./elements";
import { paramValue, type ElementDefinition } from "./elements/builder";
import { getFinish } from "./finishes";
import { ceilingHeightAt, headingOf, headingToVector, nearestWall, wallFrame } from "./frames";
import { gridLines, MeshBuilder, type MeshData } from "./meshBuilder";

const room = (extra: Partial<Room> = {}): Room => ({
  width: 7,
  depth: 5.5,
  height: 2.75,
  ceiling: { type: "flat" },
  finishes: {
    floor: "oak-wide-plank",
    ceiling: "paint-white",
    north: "paint-white",
    east: "paint-white",
    south: "paint-white",
    west: "paint-white",
  },
  baseboard: true,
  ...extra,
});

const element = (kind: string, extra: Partial<Element> = {}): Element => ({
  id: "e1",
  kind,
  name: kind,
  wall: "north",
  along: 0,
  x: 0,
  z: 0,
  rotation: 0,
  elevation: 0,
  params: {},
  finishes: {},
  ...extra,
});

/** Where a kind goes: on a wall, on the ceiling or on the floor. */
const mounted = ({ mount }: ElementDefinition, wall: WallId = "north"): Partial<Element> =>
  mount === "wall" ? { wall } : { wall: null, ...(mount === "ceiling" ? { ceiling: true } : {}) };

/** Every triangle must be real and face the same way as its vertex normals. */
function checkMesh(mesh: MeshData) {
  const { positions, normals, indices } = mesh;
  let flipped = 0;
  let empty = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const u = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]];
    const v = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const area = Math.hypot(...n);
    if (area < 1e-10) {
      empty += 1;
      continue;
    }
    const mean = [0, 1, 2].map((k) => normals[a + k] + normals[b + k] + normals[c + k]);
    if (n[0] * mean[0] + n[1] * mean[1] + n[2] * mean[2] < 0) flipped += 1;
  }
  // One assertion for the whole mesh: per-vertex assertions made this file take 15 s.
  let worst = 0;
  for (let i = 0; i < normals.length; i += 3) {
    worst = Math.max(worst, Math.abs(Math.hypot(normals[i], normals[i + 1], normals[i + 2]) - 1));
  }
  expect(worst).toBeLessThan(0.001);
  return { flipped, empty, triangles: indices.length / 3 };
}

describe("mesh builder", () => {
  it("cuts exact holes", () => {
    const mesh = new MeshBuilder().quad([0, 0, 0], [4, 0, 0], [0, 3, 0], { step: 0.25, holes: [{ u0: 1.1, u1: 2.3, v0: 0.4, v1: 1.9 }] }).build();
    let area = 0;
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[t + k] * 3);
      const ux = mesh.positions[b] - mesh.positions[a];
      const uy = mesh.positions[b + 1] - mesh.positions[a + 1];
      const vx = mesh.positions[c] - mesh.positions[a];
      const vy = mesh.positions[c + 1] - mesh.positions[a + 1];
      area += (ux * vy - uy * vx) / 2;
    }
    expect(area).toBeCloseTo(12 - 1.2 * 1.5, 4);
  });

  it("keeps grid lines in order and on the hole edges", () => {
    const lines = gridLines(2, 0.3, [0.5, 1.4, 1.4]);
    expect(lines).toContain(0.5);
    expect(lines).toContain(1.4);
    expect([...lines].sort((a, b) => a - b)).toEqual(lines);
    expect(gridLines(2, Infinity)).toEqual([0, 2]);
  });

  it("builds closed, outward-facing boxes, beveled or not", () => {
    for (const bevel of [0, 0.02]) {
      const mesh = new MeshBuilder().box([-1, 0, -0.5], [1, 0.8, 0.5], { step: 0.2, bevel }).build();
      expect(checkMesh(mesh).flipped).toBe(0);
      // Volume by the divergence theorem; only a closed, consistently wound box gets it right.
      let volume = 0;
      for (let t = 0; t < mesh.indices.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => {
          const i = mesh.indices[t + k] * 3;
          return [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]];
        });
        volume +=
          (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      }
      if (bevel === 0) expect(volume).toBeCloseTo(1.6, 3);
      else {
        expect(volume).toBeLessThan(1.6);
        expect(volume).toBeGreaterThan(1.58);
      }
    }
  });
});

describe("room frames", () => {
  it("puts x to the right and z into the room on every wall", () => {
    for (const wall of ["north", "east", "south", "west"] as const) {
      const f = wallFrame(room(), wall);
      const cross = [
        f.x[1] * f.y[2] - f.x[2] * f.y[1],
        f.x[2] * f.y[0] - f.x[0] * f.y[2],
        f.x[0] * f.y[1] - f.x[1] * f.y[0],
      ];
      for (let k = 0; k < 3; k += 1) expect(cross[k]).toBeCloseTo(f.z[k], 6);
      // Into the room means toward its centre.
      expect(f.origin[0] * f.z[0] + f.origin[2] * f.z[2]).toBeLessThan(0);
    }
  });

  it("finds the nearest wall and the ceiling height", () => {
    expect(nearestWall(room(), 0.5, -2.6)).toMatchObject({ wall: "north", along: 0.5 });
    expect(nearestWall(room(), 3.4, 1)).toMatchObject({ wall: "east", along: 1 });
    const tray = room({ ceiling: { type: "tray", border: 0.6, rise: 0.25, trough: 0.15, lip: 0.06 } });
    expect(ceilingHeightAt(tray, 0, 0)).toBeCloseTo(3);
    expect(ceilingHeightAt(tray, 3.3, 0)).toBeCloseTo(2.75);
  });

  it("converts headings both ways", () => {
    for (const heading of [0, 45, 90, 200, 315]) expect(headingOf(headingToVector(heading))).toBeCloseTo(heading, 5);
    expect(headingOf([1, 0, 0])).toBeCloseTo(90);
  });
});

describe("scene", () => {
  const ceilings: Room["ceiling"][] = [
    { type: "flat" },
    { type: "tray", border: 0.7, rise: 0.25, trough: 0.16, lip: 0.06 },
    { type: "floating", gap: 0.15, drop: 0.15 },
  ];

  it("builds every ceiling type with faces toward the room", () => {
    for (const ceiling of ceilings) {
      const scene = buildScene({ room: room({ ceiling }), elements: [] });
      for (const mesh of scene.meshes) expect(checkMesh(mesh), mesh.id).toMatchObject({ flipped: 0 });
      expect(scene.slots).toHaveLength(ceiling.type === "flat" ? 0 : 4);
    }
  });

  it.each(ELEMENTS.map((definition) => [definition.kind, definition] as const))("builds %s on every wall", (kind, definition) => {
    for (const wall of ["north", "east", "south", "west"] as const) {
      const placed = element(kind, {
        ...mounted(definition, wall),
        elevation: definition.defaultElevation ?? 0,
        rotation: 30,
      });
      const scene = buildScene({ room: room(), elements: [placed] });
      const own = scene.meshes.filter((mesh) => mesh.owner.kind === "element");
      expect(own.length).toBeGreaterThan(0);
      let vertices = 0;
      for (const mesh of own) {
        const result = checkMesh(mesh);
        expect(result, mesh.id).toMatchObject({ flipped: 0, empty: 0 });
        expect(mesh.positions.every(Number.isFinite), mesh.id).toBe(true);
        // Finishes must exist, not fall back to paint.
        expect(getFinish(mesh.finish).id, mesh.id).toBe(mesh.finish);
        vertices += mesh.positions.length / 3;
      }
      expect(vertices).toBeLessThan(45000);
      for (const slot of scene.slots) {
        expect(Math.hypot(...slot.normal)).toBeCloseTo(1, 5);
        expect(Math.hypot(slot.end[0] - slot.start[0], slot.end[1] - slot.start[1], slot.end[2] - slot.start[2])).toBeGreaterThan(0.1);
      }
      expect(new Set(scene.slots.map((slot) => slot.id)).size).toBe(scene.slots.length);
    }
  });

  it.each(ELEMENTS.map((definition) => [definition.kind, definition] as const))("survives the extremes of %s", (kind, definition) => {
    for (const end of ["min", "max"] as const) {
      const params = Object.fromEntries(definition.params.map((param) => [param.key, param[end]]));
      const scene = buildScene({
        room: room({ width: 9.5, depth: 9.5 }),
        elements: [element(kind, { params, ...mounted(definition) })],
      });
      for (const mesh of scene.meshes) {
        expect(checkMesh(mesh).flipped, `${mesh.id} at ${end}`).toBe(0);
        expect(mesh.positions.every(Number.isFinite)).toBe(true);
      }
    }
  });

  it.each(ELEMENTS.map((definition) => [definition.kind, definition] as const))("never shows the inside of %s", (kind, definition) => {
    const placed = element(kind, { ...mounted(definition), elevation: definition.defaultElevation ?? 0 });
    const { meshes } = buildScene({ room: room(), elements: [placed] });
    // Walls are in the way too: nobody sees a window frame through them.
    const positions = new Float32Array(meshes.reduce((sum, mesh) => sum + mesh.positions.length, 0));
    const indices: number[] = [];
    const owners: Array<(typeof meshes)[number]> = [];
    let offset = 0;
    for (const mesh of meshes) {
      positions.set(mesh.positions, offset);
      for (const index of mesh.indices) indices.push(index + offset / 3);
      for (let t = 0; t < mesh.indices.length; t += 3) owners.push(mesh);
      offset += mesh.positions.length;
    }
    const bvh = buildBvh(positions, new Uint32Array(indices));
    const corner = (triangle: number, which: number, k: number) => positions[indices[triangle * 3 + which] * 3 + k];
    const middle = (triangle: number, k: number) => (corner(triangle, 0, k) + corner(triangle, 1, k) + corner(triangle, 2, k)) / 3;
    const targets = owners.flatMap((mesh, triangle) => (mesh.owner.kind === "element" ? [triangle] : []));
    const box = [0, 1, 2].map((k) => {
      const values = targets.map((triangle) => middle(triangle, k));
      return [values.reduce((a, b) => Math.min(a, b)) - 0.05, values.reduce((a, b) => Math.max(a, b)) + 0.05];
    });
    const wrong = new Map<string, number>();
    let seen = 0;
    let insideOut = 0;
    for (let i = 0; i < 6000; i += 1) {
      // Eyes spread evenly around the room, looking at evenly spread points of the element.
      const eye = [(((i * 0.7549) % 1) - 0.5) * 6.8, 0.1 + ((i * 0.5698) % 1) * 2.6, (((i * 0.8191) % 1) - 0.5) * 5.3];
      if (eye.every((value, k) => value > box[k][0] && value < box[k][1])) continue;
      const target = targets[Math.floor(((i * 0.6180339) % 1) * targets.length)];
      const d = [0, 1, 2].map((k) => middle(target, k) - eye[k]);
      const distance = Math.hypot(...d);
      if (!closestHit(bvh, eye[0], eye[1], eye[2], d[0] / distance, d[1] / distance, d[2] / distance, distance + 0.5)) continue;
      const mesh = owners[HIT.triangle];
      if (mesh.owner.kind !== "element" || mesh.twoSided) continue;
      const u = [0, 1, 2].map((k) => corner(HIT.triangle, 1, k) - corner(HIT.triangle, 0, k));
      const v = [0, 1, 2].map((k) => corner(HIT.triangle, 2, k) - corner(HIT.triangle, 0, k));
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      seen += 1;
      if (n[0] * d[0] + n[1] * d[1] + n[2] * d[2] <= 0) continue;
      insideOut += 1;
      wrong.set(mesh.id, (wrong.get(mesh.id) ?? 0) + 1);
    }
    // Drapery is two-sided all over, so there is nothing to see here.
    if (kind !== "drapery") expect(seen).toBeGreaterThan(500);
    // Rays through the hairline gaps around doors and drawers can slip behind a front; whole faces can't be wrong.
    expect(insideOut, [...wrong].map(([id, times]) => `${id}: ${times}`).join(", ")).toBeLessThanOrEqual(seen * 0.005);
  });

  it.each([
    ["feature-panel", "graze", "face", { height: 4.5 }],
    // A little lower than the room, so the light would sit above the ceiling.
    ["feature-panel", "graze", "face", { height: 2.72 }],
    ["drapery", "pocket", "fabric", {}],
  ])("puts the light above a %s where it reaches it, also under a floating ceiling", (kind, slotKey, part, params) => {
    const reached = (ceiling: Room["ceiling"]) => {
      const place = room({ ceiling });
      const { meshes, slots } = buildScene({ room: place, elements: [element(kind, { params })] });
      const slot = slots.find(({ id }) => id === `e1/${slotKey}`)!;
      const [x, y, z] = slot.start.map((value, k) => (value + slot.end[k]) / 2);
      expect(y).toBeLessThan(ceilingHeightAt(place, x, z));
      const bvhs = meshes.map((mesh) => buildBvh(mesh.positions, mesh.indices));
      const mesh = meshes.find(({ id }) => id === `e1/${part}`)!;
      const { positions } = mesh;
      // By area: a curtain has many more corners where it is sewn than where it hangs.
      const { area } = buildSurfaces([{ ...mesh, reflectance: [0.5, 0.5, 0.5] }]);
      let seen = 0;
      for (let i = 0; i < positions.length; i += 3) {
        const d = [positions[i] - x, positions[i + 1] - y, positions[i + 2] - z];
        const distance = Math.hypot(...d);
        if (!bvhs.some((bvh) => closestHit(bvh, x, y, z, d[0] / distance, d[1] / distance, d[2] / distance, distance - 0.03))) seen += area[i / 3];
      }
      return seen / area.reduce((sum, value) => sum + value, 0);
    };
    const flat = reached({ type: "flat" });
    expect(flat).toBeGreaterThan(0.4);
    for (const gap of [0.1, 0.15, 0.18, 0.21, 0.3]) expect(reached({ type: "floating", gap, drop: 0.2 }), `gap of ${gap} m`).toBeGreaterThan(flat * 0.9);
  });

  it("keeps fractional choices such as bed widths", () => {
    const bed = getElementDefinition("bed")!;
    const width = (size: number) => paramValue(bed, element("bed", { params: { size } }), "size");
    expect(width(1.52)).toBe(1.52);
    // A size nobody offers becomes the closest one that exists.
    expect(width(1.6)).toBe(1.52);
  });

  it("cuts windows and niches out of the wall", () => {
    const solid = buildScene({ room: room(), elements: [] });
    const cut = buildScene({ room: room(), elements: [element("window", { elevation: 0.5, params: { width: 2, height: 1.5 } })] });
    const area = (scene: typeof solid) => {
      const surfaces = buildSurfaces(scene.meshes.filter((mesh) => mesh.id === "room/north").map((mesh) => ({ ...mesh, reflectance: [0.5, 0.5, 0.5] as [number, number, number] })));
      return surfaces.area.reduce((sum, value) => sum + value, 0);
    };
    expect(area(solid) - area(cut)).toBeCloseTo(3, 2);
    expect(cut.openings[0]).toMatchObject({ wall: "north", window: true, v0: 0.5, v1: 2 });
  });

  it("builds only the piece again that changed", () => {
    const builder = new SceneBuilder();
    const [table, bed] = ["table", "bed"].map((kind, i) => element(kind, { id: kind, wall: null, x: i * 3 - 2 }));
    const shell = room();
    const before = builder.build({ room: shell, elements: [table, bed] });
    const after = builder.build({ room: shell, elements: [{ ...table, x: table.x + 0.1 }, bed] });
    const owners = (meshes: typeof after.meshes) => [...new Set(meshes.map(({ owner }) => owner.id))].sort();
    expect(owners(after.meshes)).toEqual(expect.arrayContaining(["bed", "floor", "table"]));
    expect(owners(after.meshes.filter((mesh) => !before.meshes.includes(mesh)))).toEqual(["table"]);
  });

  it("keeps elements it doesn't know out of the picture", () => {
    expect(buildScene({ room: room(), elements: [element("time-machine")] }).meshes.every((mesh) => mesh.owner.kind === "surface")).toBe(true);
  });
});
