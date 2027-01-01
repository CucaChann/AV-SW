import { describe, expect, it } from "vitest";
import { madeUpHome } from "../layout/furnish/testing/homes";
import { startFromPlan } from "../model/fromPlan";
import type { CeilingSpec, Room } from "../model/types";
import { HOUSES } from "../plan/testing/houses";
import { buildScene } from "./build";
import { ceilingSlots } from "./planRoom";
import { shellOf } from "./shell";
import type { SceneMesh } from "./types";

const homes = Object.entries(HOUSES).map(([name, draft]) => [name, startFromPlan(draft, { name, height: 2.8 })] as const);
const CEILINGS: CeilingSpec[] = [{ type: "flat" }, { type: "tray", border: 0.6, rise: 0.25, trough: 0.15, lip: 0.08 }, { type: "floating", gap: 0.2, drop: 0.2 }];

/** Area of a mesh, and of its shadow on the floor: positive where it faces up. */
function areas({ positions: p, indices }: SceneMesh) {
  let [total, flat] = [0, 0];
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
    const [u, v] = [b, c].map((k) => [0, 1, 2].map((axis) => p[k + axis] - p[a + axis]));
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    total += Math.hypot(...n) / 2;
    flat += n[1] / 2;
  }
  return { total, flat };
}

const near = (value: number, wanted: number, by = 0.002) => expect(Math.abs(value / wanted - 1), `${value} for ${wanted}`).toBeLessThan(by);

describe("the rooms of a floor plan", () => {
  it.each(homes)("have floors in every corner of the %s, and halfway through its doors", (_, { room, elements }) => {
    const { meshes, openings } = buildScene({ room, elements });
    for (const space of shellOf(room).spaces) {
      const floor = areas(meshes.find(({ id }) => id === `room/floor/${space.id}`)!);
      const own = openings.filter(({ wall }) => space.faces.some(({ id }) => id === wall));
      const doorways = own.filter(({ v0 }) => v0 < 0.03).reduce((sum, { u0, u1, depth, window }) => sum + (u1 - u0) * (depth ? depth / 2 : window ? 0.151 : 0), 0);
      near(floor.total, space.size + doorways);
      // All of it faces up.
      near(floor.flat, floor.total, 1e-6);
    }
  });

  it.each(homes)("have walls around them with the doors and windows of the %s cut out", (_, { room, elements }) => {
    const { meshes, openings } = buildScene({ room, elements });
    for (const face of shellOf(room).faces.values()) {
      const wall = meshes.find(({ id }) => id === `room/${face.id}`)!;
      const holes = openings.filter((opening) => opening.wall === face.id).reduce((sum, { u0, u1, v0, v1 }) => sum + (u1 - u0) * (v1 - v0), 0);
      near(areas(wall).total, face.length * face.height - holes);
      for (let i = 0; i < wall.normals.length; i += 300) {
        expect(wall.normals[i]).toBeCloseTo(face.normal[0], 4);
        expect(wall.normals[i + 2]).toBeCloseTo(face.normal[1], 4);
      }
    }
  });

  it.each(CEILINGS)("have a closed ceiling: $type", (ceiling) => {
    for (const [, { room: plain, elements }] of homes) {
      const room: Room = { ...plain, ceiling };
      const { meshes, slots } = buildScene({ room, elements });
      for (const space of shellOf(room).spaces) {
        const parts = meshes.filter(({ id }) => id === `room/ceiling/${space.id}` || id.startsWith(`room/ceiling/${space.id}-`));
        // Seen from below, whatever its steps are, it covers the room once. Only the lip stands on top of the rest.
        const facing = parts.filter(({ id }) => !id.endsWith("-cove-lip")).reduce((sum, part) => sum + areas(part).flat, 0);
        near(-facing, space.size, 0.004);
        const own = slots.filter(({ id }) => space.faces.some((face) => id === `room/ceiling-${face.id}`));
        if (space.ceiling.type === "flat") expect(own).toHaveLength(0);
        else expect(own.length).toBeGreaterThan(2);
      }
      expect(new Set(slots.map(({ id }) => id)).size).toBe(slots.length);
      expect(new Set(meshes.map(({ id }) => id)).size).toBe(meshes.length);
    }
  });

  it("have a name of its own for every edge of a ceiling, also where a wall has several stretches", () => {
    for (let seed = 1; seed <= 80; seed += 1) {
      const { room } = madeUpHome(seed);
      const ids = shellOf({ ...room, ceiling: CEILINGS[1] }).spaces.flatMap(ceilingSlots).map(({ id }) => id);
      expect([seed, ids.filter((id, i) => ids.indexOf(id) < i)]).toEqual([seed, []]);
    }
  });

  it.each(homes)("don't need more points in the %s than the light can be calculated for", (_, { room, elements }) => {
    const count = buildScene({ room, elements }).meshes.reduce((sum, { positions }) => sum + positions.length / 3, 0);
    expect(count).toBeLessThan(420_000);
  });
});
