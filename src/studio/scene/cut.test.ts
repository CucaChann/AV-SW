import { describe, expect, it } from "vitest";
import { rowsOf } from "./finishes";
import { MeshBuilder, type MeshData } from "./meshBuilder";

type Loop = Array<[number, number]>;

/** Area seen from above, and from below as negative. */
function areaOf({ positions, indices }: MeshData) {
  let area = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => indices[t + k] * 3);
    const [ux, uz] = [positions[b] - positions[a], positions[b + 2] - positions[a + 2]];
    const [vx, vz] = [positions[c] - positions[a], positions[c + 2] - positions[a + 2]];
    area += (uz * vx - ux * vz) / 2;
  }
  return area;
}
/** Floor of a 6 by 5 m plot, seen from above, cut to an outline measured from its south-west corner. */
const floor = (inside: Loop[], step = 0.1) => new MeshBuilder().quad([0, 0, 5], [6, 0, 0], [0, 0, -5], { step, inside }).build();

const SLANTED: Loop = [[0.5, 0.25], [5.2, 0.4], [4.1, 3.3], [2.6, 2.1], [0.9, 4.7]];
const shoelace = (loop: Loop) => loop.reduce((sum, [x, y], i) => sum + x * loop[(i + 1) % loop.length][1] - loop[(i + 1) % loop.length][0] * y, 0) / 2;

describe("floors of any shape", () => {
  it("cover exactly what is inside, all facing up", () => {
    const mesh = floor([SLANTED]);
    expect(areaOf(mesh)).toBeCloseTo(shoelace(SLANTED), 4);
    for (let i = 1; i < mesh.normals.length; i += 3) expect(mesh.normals[i]).toBe(1);
    // Nothing is left over to light.
    expect(new Set(mesh.indices).size).toBe(mesh.positions.length / 3);
  });

  it("leave holes free, whichever way they run", () => {
    const column: Loop = [[1.5, 1], [2.1, 1.2], [1.9, 1.9]];
    for (const hole of [column, [...column].reverse()]) expect(areaOf(floor([SLANTED, hole]))).toBeCloseTo(shoelace(SLANTED) - shoelace(column), 4);
  });

  it("need no cutting for square rooms that lie off the grid", () => {
    const mesh = floor([[[1.03, 0.77], [4.21, 0.77], [4.21, 2.9], [3.02, 2.9], [3.02, 4.4], [1.03, 4.4]]]);
    expect(areaOf(mesh)).toBeCloseTo(3.18 * 2.13 + 1.99 * 1.5, 4);
    // Two triangles for each cell, and no cell much larger than asked for.
    expect(mesh.indices.length / 6).toBeLessThan((3.18 * 2.13 + 1.99 * 1.5) / 0.01 * 1.15);
  });

  it("work for outlines that go through corners of the grid", () => {
    const diamond: Loop = [[3, 1], [4, 2], [3, 3], [2, 2]];
    expect(areaOf(floor([diamond], 0.5))).toBeCloseTo(2, 5);
    expect(areaOf(floor([[[0, 0], [6, 0], [6, 5], [0, 5]]]))).toBeCloseTo(30, 4);
  });

  it("run their boards on from room to room", () => {
    const rows = rowsOf("oak-wide-plank");
    const boards = (inside: Loop[]) => new MeshBuilder(undefined, { seed: "floor", rows }).quad([0, 0, 5], [6, 0, 0], [0, 0, -5], { step: 0.1, inside }).build();
    const whole = boards([[[0, 0], [6, 0], [6, 5], [0, 5]]]);
    const [west, east] = [boards([[[0, 0], [3.3, 0], [2.7, 5], [0, 5]]]), boards([[[3.3, 0], [6, 0], [6, 5], [2.7, 5]]])];
    expect(areaOf(west) + areaOf(east)).toBeCloseTo(areaOf(whole), 3);
    // The same place shows the same spot of the same board.
    const spots = new Map<string, Set<string>>();
    const key = (values: number[]) => values.map((value) => value.toFixed(3)).join(" ");
    for (let i = 0; i < whole.positions.length / 3; i += 1) {
      const at = key([whole.positions[i * 3], whole.positions[i * 3 + 2]]);
      spots.set(at, (spots.get(at) ?? new Set()).add(key([whole.uvs[i * 2], whole.uvs[i * 2 + 1]])));
    }
    let same = 0;
    for (const { positions, uvs } of [west, east]) {
      for (let i = 0; i < positions.length / 3; i += 1) {
        const found = spots.get(key([positions[i * 3], positions[i * 3 + 2]]));
        if (!found) continue;
        expect(found.has(key([uvs[i * 2], uvs[i * 2 + 1]]))).toBe(true);
        same += 1;
      }
    }
    expect(same).toBeGreaterThan(2000);
  });
});
