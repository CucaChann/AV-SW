import { describe, expect, it } from "vitest";
import { MeshBuilder, type MeshData } from "../scene/meshBuilder";
import { cutHoles, holeOutline, type CeilingHole } from "./cutouts";

/** Ceiling of 4 x 3 m at 2.7 m, in small tiles. */
const ceiling = () => new MeshBuilder().quad([-2, 2.7, -1.5], [4, 0, 0], [0, 0, 3], { step: 0.09 }).build();
const hole = (extra: Partial<CeilingHole> = {}): CeilingHole => ({ x: 0.31, y: 2.7, z: -0.4, radius: 0.05, square: false, turn: 0, ...extra });

/** Area of the triangles as they turn; one that is inside out counts as negative. */
function area({ positions: p, indices }: MeshData) {
  let total = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
    total += ((p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2])) / 2;
  }
  return total;
}

function outlineArea(item: CeilingHole) {
  const points = holeOutline(item);
  return Math.abs(points.reduce((sum, [x, z], i) => {
    const [nx, nz] = points[(i + 1) % points.length];
    return sum + (x * nz - nx * z) / 2;
  }, 0));
}

describe("openings for recessed fixtures", () => {
  it("removes exactly the opening", () => {
    const before = ceiling();
    for (const item of [hole(), hole({ square: true, turn: 0.4 }), hole({ x: 1.98, radius: 0.04 })]) {
      const reaches = item.x + item.radius <= 2;
      const after = cutHoles(before, [item]);
      const removed = Math.abs(area(before)) - Math.abs(area(after));
      if (reaches) expect(removed).toBeCloseTo(outlineArea(item), 6);
      else expect(removed).toBeGreaterThan(0);
    }
  });

  it("makes long openings that lie across the way they face", () => {
    const before = ceiling();
    for (const turn of [0, 0.5, Math.PI / 2, -2.2]) {
      const item = hole({ square: true, turn, long: 0.06, radius: 0.025 });
      const points = holeOutline(item).map(([x, z]) => [x - item.x, z - item.z]);
      const front = [Math.sin(turn), Math.cos(turn)];
      const ahead = points.map(([x, z]) => Math.abs(x * front[0] + z * front[1]));
      const across = points.map(([x, z]) => Math.abs(x * front[1] - z * front[0]));
      for (const value of ahead) expect(value).toBeCloseTo(0.025, 9);
      for (const value of across) expect(value).toBeCloseTo(0.085, 9);
      const removed = Math.abs(area(before)) - Math.abs(area(cutHoles(before, [item])));
      expect(removed).toBeCloseTo(0.05 * 0.17, 6);
    }
  });

  it("cuts several openings, also in one tile", () => {
    const before = ceiling();
    const holes = [hole(), hole({ x: 0.5 }), hole({ x: -1.2, z: 0.8, radius: 0.09 }), hole({ x: 0.31, z: -0.29 })];
    const removed = Math.abs(area(before)) - Math.abs(area(cutHoles(before, holes)));
    expect(removed).toBeCloseTo(holes.reduce((sum, item) => sum + outlineArea(item), 0), 6);
  });

  it("keeps triangles facing the same way and textures in place", () => {
    const before = ceiling();
    const after = cutHoles(before, [hole()]);
    const p = after.positions;
    for (let i = 0; i < after.indices.length; i += 3) {
      const [a, b, c] = [after.indices[i] * 3, after.indices[i + 1] * 3, after.indices[i + 2] * 3];
      const turn = (p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]);
      expect(turn * area(before)).toBeGreaterThanOrEqual(-1e-12);
    }
    // Texture coordinates are a plain function of position on a flat ceiling.
    const slope = (before.uvs[2] - before.uvs[0]) / (before.positions[3] - before.positions[0]);
    const start = before.uvs[0] - before.positions[0] * slope;
    for (let i = before.positions.length / 3; i < p.length / 3; i += 1) {
      expect(after.uvs[i * 2]).toBeCloseTo(start + p[i * 3] * slope, 4);
      expect(after.normals[i * 3 + 1]).toBeCloseTo(before.normals[1], 5);
    }
  });

  it("leaves other surfaces alone", () => {
    const before = ceiling();
    expect(cutHoles(before, [])).toBe(before);
    expect(cutHoles(before, [hole({ y: 2.4 })])).toBe(before);
    expect(cutHoles(before, [hole({ x: 5 })])).toBe(before);
  });
});
