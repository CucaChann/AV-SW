import { describe, expect, it } from "vitest";
import { buildElement, cornersOf, cornersOutside, flickering, insidesSeen, TEST_ROOM, testElement, wrongTriangles } from "./testElement";

type Params = Record<string, number>;
const build = (params: Params) => buildElement(testElement("table", params)).meshes;

const SHAPES: Params[] = [0, 1].flatMap((shape) => [0, 1].map((set) => ({ shape, set })));
const SIZES: Params[] = [{}, { width: 0.6, depth: 0.5, height: 0.35 }, { width: 5, depth: 1.8, height: 1.1 }, { width: 1.6, depth: 0.7 }, { width: 0.9, depth: 1.5 }];
const ALL = SHAPES.flatMap((shape) => SIZES.map((size) => ({ ...shape, ...size })));

const GLASS_RADIUS = 0.0385;
type Spot = [number, number];
/** Corners of meshes as seen from above. */
const spots = (meshes: ReturnType<typeof build>) =>
  meshes.flatMap(({ positions }) => Array.from({ length: positions.length / 3 }, (_, i): Spot => [positions[i * 3], positions[i * 3 + 2]]));
/** Where a whole ring of corners comes together: the middles of round things. */
function middles(points: Spot[]) {
  const rings = new Map<string, { at: Spot; corners: number }>();
  for (const at of points) {
    const key = at.map((v) => v.toFixed(4)).join("|");
    rings.set(key, { at, corners: (rings.get(key)?.corners ?? 0) + 1 });
  }
  return [...rings.values()].filter(({ corners }) => corners > 18).map(({ at }) => at);
}

describe("table", () => {
  it.each(ALL.map((params) => [JSON.stringify(params), params] as const))("is whole with %s", (_, params) => {
    for (const mesh of build(params)) {
      expect(cornersOutside(testElement("table", params), mesh), mesh.id).toBe(0);
      expect(wrongTriangles(mesh), mesh.id).toBe(0);
    }
  });

  it("has no two faces in one place, and none missing", () => {
    for (const params of SHAPES) {
      expect(flickering(build({ width: 1.5, ...params })), JSON.stringify(params)).toEqual([]);
      const { seen, share } = insidesSeen(testElement("table", params), TEST_ROOM, 4000);
      expect(share, `${JSON.stringify(params)}: ${seen.slice(0, 5).join("; ")}`).toBeLessThan(0.0015);
    }
  });

  it("sets a place for everyone who fits, and none on top of another", () => {
    // Each place has one glass.
    const seats = (params: Params) => {
      const { positions } = build({ set: 1, ...params }).find(({ id }) => id === "el1/glasses")!;
      const spots: Array<[number, number]> = [];
      for (let i = 0; i < positions.length; i += 3) {
        const [x, z] = [positions[i], positions[i + 2]];
        if (!spots.some(([sx, sz]) => Math.hypot(sx - x, sz - z) < 0.09)) spots.push([x, z]);
      }
      return spots.length;
    };
    expect(seats({ width: 2.44, depth: 1.07 })).toBe(8);
    expect(seats({ width: 1.5, depth: 0.9 })).toBe(4);
    expect(seats({ width: 0.7, depth: 0.7 })).toBe(2);
    expect(seats({ shape: 1, width: 1.2 })).toBe(4);
    expect(seats({ shape: 1, width: 1.5 })).toBe(6);
  });

  it("keeps everything on the table, and the glasses clear of the rest", () => {
    const round: Params[] = [0.6, 0.7, 0.8, 0.95, 1.05, 1.2, 1.5, 2.4].map((width) => ({ shape: 1, width }));
    const long: Params[] = [{}, { width: 1.8, depth: 1 }, { width: 2.44, depth: 0.9 }, { width: 2, depth: 0.7 }, { width: 0.7, depth: 0.5 }];
    for (const params of [...round, ...long]) {
      const name = JSON.stringify(params);
      const laid = build({ set: 1, ...params }).filter(({ id }) => id !== "el1/top" && id !== "el1/base");
      const glasses = middles(spots(laid.filter(({ id }) => id === "el1/glasses")));
      const rest = spots(laid.filter(({ id }) => id !== "el1/glasses"));
      expect(glasses.length, name).toBeGreaterThan(0);
      if (params.shape) expect(Math.max(...spots(laid).map(([x, z]) => Math.hypot(x, z))), name).toBeLessThan(params.width / 2);
      const nearest = Math.min(...glasses.map(([gx, gz]) => Math.min(...rest.map(([x, z]) => Math.hypot(x - gx, z - gz)))));
      expect(nearest, name).toBeGreaterThan(GLASS_RADIUS);
    }
  });

  it("is bare unless it is set", () => {
    expect(build({}).map(({ id }) => id)).toEqual(["el1/top", "el1/base"]);
    expect(cornersOf(build({}))).toBeLessThan(4500);
    expect(cornersOf(build({ set: 1 }))).toBeLessThan(15000);
  });
});
