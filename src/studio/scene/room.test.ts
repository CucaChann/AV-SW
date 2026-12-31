import { describe, expect, it } from "vitest";
import { buildBvh, closestHit } from "../light/bvh";
import type { Room, Vec3 } from "../model/types";
import { buildRoom } from "./room";
import type { Opening, SceneMesh } from "./types";

const room = (ceiling: Room["ceiling"] = { type: "flat" }): Room => ({
  width: 9,
  depth: 7,
  height: 3,
  ceiling,
  finishes: { floor: "oak-wide-plank", ceiling: "paint-white", north: "paint-white", east: "paint-white", south: "paint-white", west: "paint-white" },
  baseboard: true,
});
const TRAY: Room["ceiling"] = { type: "tray", border: 0.9, rise: 0.25, lip: 0.075, trough: 0.15 };

const door: Opening = { wall: "north", u0: -1, u1: 0, v0: 0, v1: 2.4, window: false };
const window: Opening = { wall: "north", u0: 1.5, u1: 3, v0: 0.5, v1: 2, window: true };

const corners = (meshes: SceneMesh[]) => meshes.reduce((sum, mesh) => sum + mesh.positions.length / 3, 0);

const points = ({ positions }: SceneMesh) => Array.from({ length: positions.length / 3 }, (_, i): Vec3 => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]);

function raysIn(meshes: SceneMesh[]) {
  const positions = new Float32Array(meshes.flatMap((mesh) => [...mesh.positions]));
  let offset = 0;
  const indices = meshes.flatMap((mesh) => {
    const own = [...mesh.indices].map((index) => index + offset);
    offset += mesh.positions.length / 3;
    return own;
  });
  const bvh = buildBvh(positions, new Uint32Array(indices));
  return (from: Vec3, way: Vec3, far: number) => {
    const long = Math.hypot(...way);
    return closestHit(bvh, ...from, way[0] / long, way[1] / long, way[2] / long, far);
  };
}

describe("baseboards", () => {
  const { meshes } = buildRoom(room(), [door, window]);
  const board = (wall: string) => meshes.find(({ id }) => id === `room/${wall}-baseboard`)!;

  it("end at doors and go on below windows", () => {
    const xs = points(board("north")).map(([x]) => x);
    expect(xs.some((x) => x > -0.99 && x < -0.01)).toBe(false);
    expect(Math.min(...xs.filter((x) => x > -0.5))).toBeCloseTo(0, 2);
    expect(xs.some((x) => x > 1.6 && x < 2.9)).toBe(true);
  });

  it("meet in the corners without running through each other", () => {
    // Along the bisector of the corner both boards are as far from one wall as from the other.
    const north = points(board("north")).filter(([x]) => x > 4.4);
    const east = points(board("east")).filter(([, , z]) => z < -3.4);
    expect(north.length).toBeGreaterThan(4);
    for (const [x, , z] of north) expect(4.5 - x).toBeGreaterThanOrEqual(z + 3.5 - 1e-5);
    for (const [x, , z] of east) expect(z + 3.5).toBeGreaterThanOrEqual(4.5 - x - 1e-5);
    const reach = (list: Vec3[], k: 0 | 2) => list.map((p) => `${p[1].toFixed(4)}|${Math.min(4.5 - p[0], p[2] + 3.5).toFixed(4)}|${k}`);
    expect(new Set(reach(north, 0)).size).toBe(new Set(reach(east, 0)).size);
  });

  it("lie against the wall and on the floor", () => {
    const north = points(board("north"));
    const [low, high] = [Math.min(...north.map(([, y]) => y)), Math.max(...north.map(([, y]) => y))];
    expect(low).toBeCloseTo(0, 6);
    expect(high).toBeLessThan(0.125);
    for (const [, , z] of north) {
      expect(z).toBeGreaterThanOrEqual(-3.5 - 1e-6);
      expect(z).toBeLessThanOrEqual(-3.5 + 0.0141);
    }
  });
});

describe("tray ceilings", () => {
  const { meshes, slots } = buildRoom(room(TRAY), []);
  const hits = raysIn(meshes);

  it("let no ray out of the room", () => {
    for (let i = 0; i < 4000; i += 1) {
      const [a, b] = [Math.PI * 2 * ((i * 0.61803) % 1), Math.acos(1 - 2 * ((i * 0.7549) % 1))];
      const from: Vec3 = [(((i * 0.5698) % 1) - 0.5) * 8, 0.2 + ((i * 0.3247) % 1) * 2.6, (((i * 0.8191) % 1) - 0.5) * 6];
      expect(hits(from, [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)], 50)).toBe(true);
    }
  });

  it("hide the strip from every eye below the ceiling", () => {
    expect(slots.map(({ id }) => id)).toEqual(["room/ceiling-north", "room/ceiling-east", "room/ceiling-south", "room/ceiling-west"]);
    for (const slot of slots) {
      for (let i = 0; i < 400; i += 1) {
        const share = (i * 0.61803) % 1;
        const lamp = slot.start.map((value, k) => value + (slot.end[k] - value) * share) as Vec3;
        // Seated, standing, and right below the ceiling.
        const eye: Vec3 = [(((i * 0.7549) % 1) - 0.5) * 8.6, [1.1, 1.65, 2.9][i % 3], (((i * 0.5698) % 1) - 0.5) * 6.6];
        const way = lamp.map((value, k) => value - eye[k]) as Vec3;
        expect(hits(eye, way, Math.hypot(...way) - 0.004)).toBe(true);
      }
    }
  });
});

it("stays within its corners", () => {
  // Every corner costs time while the light is worked out, and the room has the most of all.
  expect(corners(buildRoom(room(), [door, window]).meshes)).toBeLessThan(86800);
  expect(corners(buildRoom(room(TRAY), [door, window]).meshes)).toBeLessThan(125600);
});
