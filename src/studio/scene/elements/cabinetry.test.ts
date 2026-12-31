import { describe, expect, it } from "vitest";
import { buildBvh, closestHit } from "../../light/bvh";
import type { SceneMesh } from "../types";
import { ElementBuilder } from "./builder";
import { BOARD, cabinetFronts, FRONT_STYLE, GAP, PULL_STYLE, pulls, type Front } from "./cabinetry";
import { KITCHEN } from "./kitchen";
import { flickering, TEST_ROOM, testElement, wrongTriangles } from "./testElement";

/** A builder whose own axes are those of the room. */
const bench = () => new ElementBuilder(TEST_ROOM, testElement("island"), KITCHEN[1]);
const find = (meshes: SceneMesh[], name: string) => meshes.find(({ id }) => id === `el1/${name}`)!;

function boundsOf({ positions }: SceneMesh) {
  const along = (axis: number) => positions.filter((_, i) => i % 3 === axis);
  return [0, 1, 2].map((axis) => ({ min: Math.min(...along(axis)), max: Math.max(...along(axis)) }));
}

describe("cabinet fronts", () => {
  const styles = Object.entries(FRONT_STYLE);

  it.each(styles)("are whole boards at every size: %s", (_, style) => {
    for (const [width, height] of [[0.1, 0.09], [0.15, 0.72], [0.45, 0.18], [0.6, 0.72], [0.9, 0.3], [0.6, 2.4]]) {
      const b = bench();
      const fronts = cabinetFronts(b.part("fronts", "cabinet"), -width, width, 0.1, 0.1 + height, 0.5, width, () => 1, { style });
      expect(fronts).toHaveLength(2);
      const mesh = find(b.build(), "fronts");
      expect(wrongTriangles(mesh), `${width} x ${height}`).toBe(0);
      const [x, y, z] = boundsOf(mesh);
      expect(x.min).toBeCloseTo(-width + GAP, 5);
      expect(x.max).toBeCloseTo(width - GAP, 5);
      expect(y.min).toBeCloseTo(0.1 + GAP, 5);
      expect(y.max).toBeCloseTo(0.1 + height - GAP, 5);
      expect(z.min).toBeCloseTo(0.5, 5);
      expect(z.max).toBeCloseTo(0.5 + BOARD, 5);
    }
  });

  it("leave gaps of two to three millimetres, with darkness behind them", () => {
    const b = bench();
    const fronts = cabinetFronts(b.part("fronts", "cabinet"), -0.9, 0.9, 0.1, 0.88, 0.5, 0.6, (i) => (i === 1 ? 3 : 1), { dark: b.part("dark", "rubber-black") });
    expect(fronts).toHaveLength(5);
    const across = fronts[1].x0 - fronts[0].x1;
    const up = fronts[2].y0 - fronts[1].y1;
    for (const gap of [across, up]) {
      expect(gap).toBeGreaterThanOrEqual(0.002);
      expect(gap).toBeLessThanOrEqual(0.003);
    }
    // Nobody can look into the cabinet, from any side.
    const meshes = b.build();
    expect(flickering(meshes)).toEqual([]);
    const bvhs = meshes.map(({ positions, indices }) => buildBvh(positions, indices));
    for (const [x, y] of [[-0.3, 0.5], [0.3, 0.5], [0, fronts[2].y0 - GAP], [-0.3, fronts[2].y0 - GAP]]) {
      for (const [dx, dy] of [[0, 0], [0.05, 0], [0, -0.05], [0.6, 0.3], [-0.6, -0.3]]) {
        const l = Math.hypot(dx, dy, 1);
        const seen = bvhs.some((bvh) => closestHit(bvh, x - dx * 0.1, y - dy * 0.1, 0.62, dx / l, dy / l, -1 / l, 1));
        expect(seen, `${x}, ${y} toward ${dx}, ${dy}`).toBe(true);
      }
    }
  });
});

describe("pulls", () => {
  const drawer: Front = { x0: -0.4, x1: 0.4, y0: 0.6, y1: 0.86 };
  const door: Front = { x0: 0.5, x1: 1.0, y0: 0.1, y1: 0.86, pull: "left" };
  const tall: Front = { x0: 1.1, x1: 1.6, y0: 0.1, y1: 2.4, pull: "right" };
  const pullOn = (front: Front, style: number, high = false, reach = 0.029) => {
    const b = bench();
    pulls(b, [front], 0.502, high, { style, reach });
    const mesh = find(b.build(), "pulls");
    expect(wrongTriangles(mesh)).toBe(0);
    return boundsOf(mesh);
  };
  const FACE = 0.5 + BOARD;

  it.each([["bar", PULL_STYLE.bar], ["edge", PULL_STYLE.edge], ["knob", PULL_STYLE.knob]] as const)("sit on the front and stay within it: %s", (_, style) => {
    for (const front of [drawer, door, tall]) {
      const [x, y, z] = pullOn(front, style);
      expect(x.min).toBeGreaterThan(front.x0);
      expect(x.max).toBeLessThan(front.x1);
      expect(y.min).toBeGreaterThan(front.y0);
      expect(y.max).toBeLessThan(front.y1 + 0.0025);
      expect(z.min).toBeLessThanOrEqual(FACE + 1e-6);
      expect(z.max).toBeLessThanOrEqual(FACE + 0.029 + 1e-6);
      expect(z.max).toBeGreaterThan(FACE + 0.01);
    }
  });

  it("are in the middle of drawers and near the opening edge of doors", () => {
    const [across] = pullOn(drawer, PULL_STYLE.bar);
    expect(across.min + across.max).toBeCloseTo(0, 5);
    const [left] = pullOn(door, PULL_STYLE.bar);
    expect(left.max).toBeLessThan(door.x0 + 0.05);
    const [right, hand] = pullOn(tall, PULL_STYLE.bar);
    expect(right.min).toBeGreaterThan(tall.x1 - 0.05);
    // As high as a hand.
    expect((hand.min + hand.max) / 2).toBeCloseTo(1.05, 1);
    // At the bottom of wall cabinets.
    const [, low] = pullOn({ ...door, y0: 1.42, y1: 2.3 }, PULL_STYLE.bar, true);
    expect(low.max).toBeLessThan(1.8);
  });

  it("can be left out, for all doors or for one", () => {
    const b = bench();
    pulls(b, [drawer, door], 0.502, false, { style: PULL_STYLE.none });
    pulls(b, [{ ...door, pull: "none" }], 0.502, false);
    expect(b.build()).toEqual([]);
  });

  it("stand out no farther than before when nothing else is asked", () => {
    const b = bench();
    pulls(b, [drawer, door], 0.502, false);
    expect(boundsOf(find(b.build(), "pulls"))[2].max).toBeCloseTo(FACE + 0.02, 5);
  });
});
