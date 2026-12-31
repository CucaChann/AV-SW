import { describe, expect, it } from "vitest";
import type { Element, Room } from "../../model/types";
import { elementFrame } from "../frames";
import type { SceneMesh } from "../types";
import { BATH } from "./bath";
import { PILE } from "./bathParts";
import { ElementBuilder, type ElementDefinition } from "./builder";

const room: Room = {
  width: 9,
  depth: 9,
  height: 2.75,
  ceiling: { type: "flat" },
  finishes: { floor: "limestone", ceiling: "paint-white", north: "paint-white", east: "paint-white", south: "paint-white", west: "paint-white" },
  baseboard: false,
};

function build(definition: ElementDefinition, params: Record<string, number> = {}, id = "e1") {
  const wall = definition.mount === "wall" ? ("north" as const) : null;
  const element: Element = { id, kind: definition.kind, name: definition.label, wall, along: 0.4, x: 0.3, z: -0.2, rotation: 0, elevation: definition.defaultElevation ?? 0, params, finishes: {} };
  const builder = new ElementBuilder(room, element, definition);
  definition.build(builder);
  return { element, slots: builder.slots, own: builder.build() };
}

/** Defaults, everything at its smallest, everything at its largest, and every choice in between. */
const variants = ({ params }: ElementDefinition): Array<Record<string, number>> => [
  {},
  ...(["min", "max"] as const).map((end) => Object.fromEntries(params.map((param) => [param.key, param[end]]))),
  ...params.flatMap(({ key, kind, options }) => (options ? options.map(({ value }) => ({ [key]: value })) : kind === "toggle" ? [{ [key]: 0 }, { [key]: 1 }] : [])),
];

const corners = (meshes: SceneMesh[]) => meshes.reduce((sum, { positions }) => sum + positions.length / 3, 0);

const definition = (kind: string) => BATH.find((item) => item.kind === kind)!;
const all = BATH.map((item) => [item.label, item] as const);

/** Triangles that face away from what their corners say is outside. */
function insideOut({ positions: p, normals: n, indices }: SceneMesh) {
  let wrong = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => indices[t + k] * 3);
    const u = [0, 1, 2].map((k) => p[b + k] - p[a + k]);
    const v = [0, 1, 2].map((k) => p[c + k] - p[a + k]);
    const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const out = [0, 1, 2].map((k) => n[a + k] + n[b + k] + n[c + k]);
    if (Math.hypot(...face) < 1e-10 || face[0] * out[0] + face[1] * out[1] + face[2] * out[2] < 0) wrong += 1;
  }
  return wrong;
}

type Face = { id: string; at: number[][]; n: number[]; low: number[]; high: number[] };

/** Normal of the triangle a, b, c, twice as long as its area. */
function cross(a: number[], b: number[], c: number[]) {
  const [u, v] = [b, c].map((q) => q.map((x, k) => x - a[k]));
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
}

const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Area two faces in one plane have in common: the first one, cut along the edges of the second. */
function shared(face: Face, { at, n }: Face) {
  const rest = at.reduce((shape, a, k) => {
    const side = (q: number[]) => dot(cross(a, at[(k + 1) % 3], q), n);
    return shape.flatMap((q, i) => {
      const next = shape[(i + 1) % shape.length];
      const [s, t] = [side(q), side(next)];
      const edge = s * t < 0 ? [q.map((x, j) => x + ((next[j] - x) * s) / (s - t))] : [];
      return s >= 0 ? [q, ...edge] : edge;
    });
  }, face.at);
  return rest.slice(2).reduce((sum, q, i) => sum + Math.hypot(...cross(rest[0], rest[i + 1], q)) / 2, 0);
}

/** Pairs of parts with faces that lie in one plane, look the same way and overlap: they would flicker. */
function flickering(meshes: SceneMesh[]) {
  const planes = new Map<string, Face[]>();
  for (const { id, positions: p, indices } of meshes) {
    for (let t = 0; t < indices.length; t += 3) {
      const at = [0, 1, 2].map((k) => [0, 1, 2].map((i) => p[indices[t + k] * 3 + i]));
      const whole = cross(at[0], at[1], at[2]);
      const n = whole.map((x) => x / Math.hypot(...whole));
      const key = [...n.map((x) => Math.round(x * 500)), Math.round(dot(n, at[0]) * 5000)].join();
      if (!planes.has(key)) planes.set(key, []);
      const [low, high] = [Math.min, Math.max].map((end) => [0, 1, 2].map((k) => end(at[0][k], at[1][k], at[2][k])));
      planes.get(key)!.push({ id, at, n, low, high });
    }
  }
  const near = (a: Face, b: Face) => [0, 1, 2].every((k) => a.low[k] <= b.high[k] && b.low[k] <= a.high[k]);
  const found = new Set<string>();
  for (const faces of planes.values()) {
    // From left to right, so that each one only meets its neighbours.
    faces.sort((a, b) => a.low[0] - b.low[0]);
    faces.forEach((a, i) => {
      for (let k = i + 1; k < faces.length && faces[k].low[0] <= a.high[0]; k += 1) if (near(a, faces[k]) && shared(a, faces[k]) > 2e-7) found.add(`${a.id} and ${faces[k].id}`);
    });
  }
  return [...found];
}

describe("bathrooms", () => {
  it.each(all)("%s stays inside the size it gives", (_label, item) => {
    for (const params of variants(item)) {
      const { element, own } = build(item, params);
      const full = Object.fromEntries(item.params.map((param) => [param.key, params[param.key] ?? param.default]));
      const size = item.size(full, room);
      const { origin } = elementFrame(room, element);
      // The counter reaches 4 mm over the cabinet on both sides.
      const spare = 0.0045;
      let [x, low, high, front, back] = [0, 0, 0, 0, 0];
      for (const { positions } of own) {
        for (let i = 0; i < positions.length; i += 3) {
          x = Math.max(x, Math.abs(positions[i] - origin[0]));
          low = Math.min(low, positions[i + 1] - origin[1]);
          high = Math.max(high, positions[i + 1] - origin[1]);
          front = Math.max(front, positions[i + 2] - origin[2]);
          back = Math.min(back, positions[i + 2] - origin[2]);
        }
      }
      const about = JSON.stringify(params);
      expect(x, about).toBeLessThanOrEqual(size.width / 2 + spare);
      expect(high, about).toBeLessThanOrEqual(size.height + 0.001);
      expect(low, about).toBeGreaterThanOrEqual(-0.0001);
      expect(front, about).toBeLessThanOrEqual((item.mount === "wall" ? size.depth : size.depth / 2) + spare);
      expect(back, about).toBeGreaterThanOrEqual((item.mount === "wall" ? 0 : -size.depth / 2) - spare);
    }
  });

  it.each(all)("%s has only sound faces that look outward", (_label, item) => {
    for (const params of variants(item)) {
      for (const mesh of build(item, params).own) {
        expect(mesh.positions.every(Number.isFinite), `${mesh.id} ${JSON.stringify(params)}`).toBe(true);
        expect(insideOut(mesh), `${mesh.id} ${JSON.stringify(params)}`).toBe(0);
      }
    }
  });

  it.each(all)("%s has no two faces in one plane", (_label, item) => {
    for (const params of variants(item)) expect(flickering(build(item, params).own), JSON.stringify(params)).toEqual([]);
  });

  it("builds towels the same way every time, and not two alike", () => {
    const towels = (id: string) => build(definition("towel-bar"), {}, id).own.find(({ id: name }) => name.endsWith("/towels"))!.positions;
    expect(towels("e1")).toEqual(towels("e1"));
    expect(towels("e1")).not.toEqual(towels("e2"));
  });

  it("lays terry without stretching it", () => {
    for (const [kind, id] of [["towel-bar", "towels"], ["vanity", "towels"], ["bath-mat", "mat"]]) {
      const { positions: p, uvs, indices } = build(definition(kind)).own.find((mesh) => mesh.id.endsWith(`/${id}`))!;
      const scales: number[] = [];
      for (let t = 0; t < indices.length; t += 3) {
        const [a, b] = [indices[t], indices[t + 1]];
        const long = Math.hypot(...[0, 1, 2].map((k) => p[a * 3 + k] - p[b * 3 + k]));
        if (long > 0.02) scales.push(Math.hypot(uvs[a * 2] - uvs[b * 2], uvs[a * 2 + 1] - uvs[b * 2 + 1]) / long);
      }
      scales.sort((q, r) => q - r);
      const pile = kind === "bath-mat" ? PILE * 0.6 : PILE;
      expect(scales[Math.floor(scales.length * 0.1)], kind).toBeGreaterThan(pile * 0.85);
      expect(scales[Math.floor(scales.length * 0.9)], kind).toBeLessThan(pile * 1.15);
    }
  });

  it("keeps the places for light on the vanity, and nothing in front of them", () => {
    const keys = ["mirror-top", "mirror-bottom", "mirror-left", "mirror-right", "under"];
    for (const params of variants(definition("vanity")).filter(({ floating }) => floating !== 0)) {
      const { slots, own } = build(definition("vanity"), params);
      expect(slots.map(({ id }) => id)).toEqual(keys.map((key) => `e1/${key}`));
      // The halo shines down between the wall and the back of the mirror.
      const halo = slots.find(({ id }) => id.endsWith("mirror-bottom"))!;
      const [from, to] = [halo.end[0], halo.start[0]];
      for (const { id, positions } of own.filter((mesh) => !mesh.id.includes("/mirror"))) {
        for (let i = 0; i < positions.length; i += 3) {
          const above = positions[i + 1] > halo.start[1] - 0.06 && positions[i + 1] < halo.start[1] + 0.02;
          const behind = positions[i + 2] < halo.start[2] + 0.012;
          expect(above && behind && positions[i] > from && positions[i] < to, id).toBe(false);
        }
      }
    }
  });

  it("spends corners with care", () => {
    const starter = { width: 2.1, basins: 2, mirrorWidth: 1.9, mirrorHeight: 1.15 };
    expect(corners(build(definition("vanity"), starter).own)).toBeLessThan(14000);
    expect(corners(build(definition("tub")).own)).toBeLessThan(7000);
    for (const kind of ["glass-screen", "shower", "towel-bar", "toilet", "bath-mat"]) {
      for (const params of variants(definition(kind))) expect(corners(build(definition(kind), params).own), `${kind} ${JSON.stringify(params)}`).toBeLessThan(6000);
    }
  });
});
