import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { frameShot, halton, shotAt } from "./photo";

const camera = () => {
  const result = new PerspectiveCamera(50, 1.5, 0.1, 50);
  result.position.set(1, 1.6, 4);
  result.lookAt(-0.5, 1, 0);
  result.updateMatrixWorld();
  return result;
};

const seen = (from: PerspectiveCamera, point: Vector3) => {
  from.updateMatrixWorld();
  const { x, y } = point.clone().project(from);
  return [(x + 1) * 600, (1 - y) * 400];
};

describe("photo shots", () => {
  it("spreads evenly", () => {
    const values = Array.from({ length: 64 }, (_, i) => halton(i + 1, 2));
    expect(values.reduce((sum, value) => sum + value, 0) / 64).toBeCloseTo(0.5, 1);
    expect(new Set(values).size).toBe(64);
  });

  it("stays on the lens and near the pixel", () => {
    for (let i = 0; i < 200; i += 1) {
      const { shift, lens } = shotAt(i, 0.01);
      expect(Math.hypot(...lens)).toBeLessThanOrEqual(0.01);
      expect(Math.max(...shift.map(Math.abs))).toBeLessThanOrEqual(0.65);
    }
  });

  it("keeps the focus distance sharp and blurs what is nearer and farther", () => {
    const view = camera();
    const forward = new Vector3(0, 0, -1).applyQuaternion(view.quaternion);
    const right = new Vector3(1, 0, 0).applyQuaternion(view.quaternion);
    const at = (distance: number, side = 0) => view.position.clone().addScaledVector(forward, distance).addScaledVector(right, side);
    const points = [at(3), at(3, 0.8), at(1), at(9)];
    const before = points.map((point) => seen(view, point));
    const putBack = frameShot(view, 1200, 800, { shift: [0, 0], lens: [0.008, 0.006] }, 3);
    const after = points.map((point) => seen(view, point));
    const moved = before.map(([x, y], i) => Math.hypot(after[i][0] - x, after[i][1] - y));
    expect(moved[0]).toBeLessThan(0.05);
    expect(moved[1]).toBeLessThan(0.05);
    expect(moved[2]).toBeGreaterThan(4);
    expect(moved[3]).toBeGreaterThan(1.5);
    putBack();
    expect(seen(view, points[2])).toEqual(before[2]);
  });

  it("shifts by whole parts of a pixel for smooth edges", () => {
    const view = camera();
    const point = new Vector3(0.2, 1, 0.5);
    const [x, y] = seen(view, point);
    frameShot(view, 1200, 800, { shift: [0.5, -0.25], lens: [0, 0] }, 3);
    const [nx, ny] = seen(view, point);
    expect(nx - x).toBeCloseTo(-0.5, 5);
    expect(ny - y).toBeCloseTo(0.25, 5);
  });
});
