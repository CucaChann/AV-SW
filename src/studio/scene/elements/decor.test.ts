import { describe, expect, it } from "vitest";
import { MeshBuilder, type MeshData } from "../meshBuilder";
import { book, BOTH } from "./books";
import { CLOTHS, COLUMN, EDITIONS, FORMATS, PAGES, PLAIN, type Format } from "./editions";
import { spun } from "./ornaments";

const volume = (index: number) => {
  const edition = EDITIONS[index];
  const { depth, thickness } = FORMATS[edition.format];
  return { edition, thick: thickness[1], height: edition.height, deep: depth[1] };
};
const drawn = (index: number, flat = false) => {
  const builder = new MeshBuilder();
  book(builder, { ...volume(index), flat }, { ...BOTH, foot: true });
  return builder.build();
};
const range = ({ positions }: MeshData, axis: number) => {
  const values = positions.filter((_, i) => i % 3 === axis);
  return [Math.min(...values), Math.max(...values)];
};

describe("the picture of all bindings", () => {
  it("gives every spine a place of its own", () => {
    const places = EDITIONS.map(({ cloth, format, u, top, height }) => {
      const half = COLUMN / FORMATS[format].heights.length / 2;
      expect(FORMATS[format].thickness[1] + 0.004).toBeLessThan(half * 2 + 0.006);
      expect(u - half).toBeGreaterThan(cloth * COLUMN - 1e-9);
      expect(u + half).toBeLessThan((cloth + 1) * COLUMN + 1e-9);
      return { left: u - half, right: u + half, low: top - height, top };
    });
    places.forEach((one, i) =>
      places.slice(i + 1).forEach((other) => {
        const apart = one.right <= other.left + 1e-9 || other.right <= one.left + 1e-9 || one.low > other.top || other.low > one.top;
        expect(apart).toBe(true);
      }),
    );
    expect(Math.min(...places.map((place) => place.low))).toBeGreaterThan(PLAIN[1]);
    expect(PAGES[1]).toBeLessThan(PLAIN[0]);
    expect(Math.max(...places.map((place) => place.top))).toBeLessThan(1);
  });

  it("stays inside the column of its cloth", () => {
    EDITIONS.forEach(({ cloth }, index) => {
      const { uvs } = drawn(index);
      for (let i = 0; i < uvs.length; i += 2) {
        expect(uvs[i]).toBeGreaterThan(cloth * COLUMN - 0.001);
        expect(uvs[i]).toBeLessThan((cloth + 1) * COLUMN + 0.001);
        expect(uvs[i + 1]).toBeGreaterThan(0);
        expect(uvs[i + 1]).toBeLessThan(1);
      }
    });
    expect(CLOTHS).toHaveLength(10);
  });
});

describe("a book", () => {
  it("has the size it was given, with its spine at the front", () => {
    for (const index of [0, 2, 4, EDITIONS.length - 1]) {
      const { thick, height, deep } = volume(index);
      const mesh = drawn(index);
      expect(range(mesh, 0)[0]).toBeCloseTo(0, 3);
      expect(range(mesh, 0)[1]).toBeCloseTo(thick, 3);
      expect(range(mesh, 1)).toEqual([0, expect.closeTo(height, 5)]);
      expect(range(mesh, 2)[0]).toBeCloseTo(-deep, 5);
      expect(range(mesh, 2)[1]).toBeCloseTo(0, 5);
    }
  });

  it("shows its pages a little below the cover", () => {
    const { height } = volume(3);
    const { positions, normals } = drawn(3);
    const heights = new Set<number>();
    for (let i = 0; i < positions.length; i += 3) if (normals[i + 1] > 0.99) heights.add(Math.round((height - positions[i + 1]) * 1e4));
    expect([...heights].sort((a, b) => a - b)).toEqual([0, 30]);
  });

  it("takes few corners, as a room can hold hundreds", () => {
    for (const format of Object.keys(FORMATS) as Format[]) {
      const index = EDITIONS.findIndex((edition) => edition.format === format);
      const hidden = new MeshBuilder();
      const one = volume(index);
      book(hidden, one, { left: one.height, right: one.height });
      expect(hidden.vertexCount).toBeLessThan(85);
    }
  });
});

/** Edges that belong to one triangle only: where one could look in. */
function openEdges({ positions, indices }: MeshData) {
  const uses = new Map<string, number>();
  const corner = (i: number) => [0, 1, 2].map((k) => Math.round(positions[i * 3 + k] * 1e6)).join();
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => corner(indices[t + k]));
    for (const edge of [[a, b], [b, c], [c, a]]) {
      const key = edge.sort().join("/");
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }
  return [...uses.values()].filter((count) => count === 1).length;
}

describe("a turned piece", () => {
  it("is closed everywhere but at its foot", () => {
    const builder = new MeshBuilder();
    spun(builder, [0, 0, 0], [[0.02, 0], [0.02, 0.03], [0.0008, 0.04]], 12);
    expect(openEdges(builder.build())).toBe(12);
  });
});
