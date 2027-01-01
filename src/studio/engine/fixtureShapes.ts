/** Shapes that lamps are made of: turned and square parts, honeycomb louvers and cords. */
import { BufferGeometry, Float32BufferAttribute, Uint32BufferAttribute } from "three";
import type { Vec3 } from "../model/types";
import { MeshBuilder } from "../scene/meshBuilder";

/** Radius (half the width of square parts) and height, up the outside and down the inside as for `MeshBuilder.lathe`. */
export type Profile = Array<[number, number]>;

/** Fixtures of one kind are drawn from one geometry, so sixty downlights take no more memory than one. */
const shapes = new Map<string, BufferGeometry>();

export function shape(name: string, sizes: readonly unknown[], draw: (b: MeshBuilder) => void): BufferGeometry {
  const key = [name, ...sizes.map((size) => (typeof size === "number" ? size.toFixed(5) : String(size)))].join("|");
  let geometry = shapes.get(key);
  if (!geometry) {
    const builder = new MeshBuilder();
    draw(builder);
    geometry = geometryOf(builder);
    geometry.userData.shared = true;
    shapes.set(key, geometry);
  }
  return geometry;
}

export function geometryOf(builder: MeshBuilder) {
  const { positions, normals, uvs, indices } = builder.build();
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(new Uint32BufferAttribute(indices, 1));
  return geometry;
}

/** One column of corners around a part: how it goes out with the radius, what is added for the corner radius, and which way it faces. */
type Column = { out: [number, number]; ease: [number, number]; facing: [number, number] };

/** Corners of square parts are eased this much at most. */
const CORNER = 0.0028;

function columnsOf(square: boolean, segments: number): Column[] {
  if (!square) {
    return Array.from({ length: segments + 1 }, (_, i) => {
      const angle = (i / segments) * Math.PI * 2;
      const facing: [number, number] = [Math.cos(angle), -Math.sin(angle)];
      return { out: facing, ease: [0, 0], facing };
    });
  }
  const columns = [0, 1, 2, 3].flatMap((corner) =>
    [0, 1, 2, 3].map((step) => {
      const angle = ((corner * 3 + step) / 6) * Math.PI;
      const middle = ((corner * 2 + 1) / 4) * Math.PI;
      const facing: [number, number] = [Math.cos(angle), -Math.sin(angle)];
      const out: [number, number] = [Math.sign(Math.cos(middle)), -Math.sign(Math.sin(middle))];
      return { out, ease: [facing[0] - out[0], facing[1] - out[1]] as [number, number], facing };
    }),
  );
  return [...columns, columns[0]];
}

export type TurnOptions = {
  square?: boolean;
  segments?: number;
  /** Share of the lamp's brightness that shows on each point of the profile. It goes where the texture's v would be. */
  glow?: number[];
  /** Square parts only: how much longer they are along x, to both sides. */
  stretch?: number;
};

/** Turned part around the y axis, or one with four sides. Smooth except at corners sharper than 50 degrees. */
export function turn(b: MeshBuilder, profile: Profile, { square = false, segments = 40, glow, stretch = 0 }: TurnOptions = {}) {
  const columns = columnsOf(square, segments);
  const flat = profile.slice(1).map(([r, y], j): [number, number] => {
    const [dr, dy] = [r - profile[j][0], y - profile[j][1]];
    const l = Math.hypot(dr, dy) || 1;
    return [dy / l, -dr / l];
  });
  const blend = (j: number, other: number): [number, number] => {
    const [own, next] = [flat[j], flat[other]];
    if (!next || own[0] * next[0] + own[1] * next[1] < 0.64) return own;
    const l = Math.hypot(own[0] + next[0], own[1] + next[1]);
    return [(own[0] + next[0]) / l, (own[1] + next[1]) / l];
  };
  const ring = (point: number, [out, up]: [number, number]) => {
    const first = b.vertexCount;
    const [r, y] = profile[point];
    const ease = Math.min(CORNER, r * 0.35);
    let along = 0;
    let before: [number, number] | null = null;
    for (const column of columns) {
      const at: [number, number] = [column.out[0] * (r + stretch) + column.ease[0] * ease, column.out[1] * r + column.ease[1] * ease];
      if (before) along += Math.hypot(at[0] - before[0], at[1] - before[1]);
      before = at;
      b.vertex([at[0], y, at[1]], [column.facing[0] * out, up, column.facing[1] * out], glow ? 0 : along, glow ? glow[point] : y);
    }
    return first;
  };
  for (let j = 0; j < flat.length; j += 1) {
    const low = ring(j, blend(j, j - 1));
    const high = ring(j + 1, blend(j, j + 1));
    for (let i = 0; i + 1 < columns.length; i += 1) {
      // What ends in a point has no triangles there; what is longer ends in a line.
      const long = stretch > 0 && columns[i].out[0] !== columns[i + 1].out[0];
      if (long || profile[j][0] > 1e-6) b.triangle(low + i, low + i + 1, high + i + 1);
      if (long || profile[j + 1][0] > 1e-6) b.triangle(low + i, high + i + 1, high + i);
    }
  }
  return b;
}

/** Flange around an opening, with an eased edge. Plastered in, a light only shows the thin rim that the plaster runs up to. */
export const flange = (r: number, wide: number, plaster: boolean): Profile =>
  plaster
    ? [[r - 0.0004, 0.005], [r - 0.0004, 0], [r + 0.0002, -0.0005], [r + 0.0034, -0.0004], [r + 0.0042, 0.0002]]
    : [[r - 0.0004, 0.005], [r - 0.0004, -0.0009], [r + 0.0007, -0.0019], [r + wide - 0.0018, -0.0013], [r + wide - 0.0003, -0.0007], [r + wide, 0.0002]];

/** Smooth line through points, for parts that a potter or a metal spinner shapes. */
export function smoothed(points: Profile, steps = 4): Profile {
  const at = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))];
  const line: Profile = [points[0]];
  for (let i = 0; i + 1 < points.length; i += 1) {
    const [p, q, r, s] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      const through = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
      line.push([Math.max(0, through(p[0], q[0], r[0], s[0])), through(p[1], q[1], r[1], s[1])]);
    }
  }
  return line;
}

/** Radius of the cords that lamps have, metres. */
export const CORD = 0.0027;

/** A cord hangs straight, but not like a ruler: it remembers the box it came in. */
export function cordShape(from: number, to: number, seed: string) {
  let turnOf = 0;
  for (const letter of seed) turnOf = (turnOf * 31 + letter.charCodeAt(0)) % 628;
  const around = turnOf / 100;
  const long = to - from;
  const points = Math.max(6, Math.min(26, Math.round(long / 0.045)));
  const sway = Math.min(0.0034, long * 0.006);
  const path = Array.from({ length: points + 1 }, (_, i): Vec3 => {
    const t = i / points;
    const off = sway * Math.sin(t * Math.PI) * (0.7 + 0.6 * Math.sin(t * 9 + around));
    return [Math.cos(around) * off, from + long * t, Math.sin(around) * off];
  });
  return geometryOf(new MeshBuilder().tube(path, CORD, { segments: 10 }));
}

/** Enough corners for a round edge to look round from half a metre. */
export const roundness = (radius: number) => Math.round(Math.min(40, 26 + radius * 280) / 4) * 4;

/**
 * Honeycomb that keeps a narrow beam from glaring: cells between two heights,
 * with walls as thick as those of the real thing. `glow` is the lamp's share on
 * the walls next to it and at the open end.
 */
export function honeycomb(b: MeshBuilder, radius: number, top: number, bottom: number, glow: [number, number]) {
  const rings = 3;
  const pitch = (radius * 2) / (rings * 2 + 0.9);
  const outer = pitch / Math.sqrt(3);
  const inner = outer - Math.max(0.0003, pitch * 0.055);
  for (let q = -rings; q <= rings; q += 1) {
    for (let s = Math.max(-rings, -q - rings); s <= Math.min(rings, -q + rings); s += 1) {
      const x = pitch * (q + s / 2);
      const z = (pitch * s * Math.sqrt(3)) / 2;
      const corner = (k: number, r: number): [number, number] => {
        const angle = ((k + 0.5) / 3) * Math.PI;
        return [x + Math.cos(angle) * r, z + Math.sin(angle) * r];
      };
      for (let k = 0; k < 6; k += 1) {
        const [a, c] = [corner(k, inner), corner(k + 1, inner)];
        const [d, e] = [corner(k, outer), corner(k + 1, outer)];
        const middle = ((k + 1) / 3) * Math.PI;
        const inward: Vec3 = [-Math.cos(middle), 0, -Math.sin(middle)];
        const wall = [b.vertex([a[0], top, a[1]], inward, 0, glow[0]), b.vertex([c[0], top, c[1]], inward, 0, glow[0]), b.vertex([c[0], bottom, c[1]], inward, 0, glow[1]), b.vertex([a[0], bottom, a[1]], inward, 0, glow[1])];
        b.triangle(wall[0], wall[2], wall[1]);
        b.triangle(wall[0], wall[3], wall[2]);
        const rim = [a, c, e, d].map(([px, pz]) => b.vertex([px, bottom, pz], [0, -1, 0], 0, glow[1] * 0.5));
        b.triangle(rim[0], rim[2], rim[1]);
        b.triangle(rim[0], rim[3], rim[2]);
      }
    }
  }
}

/** Head of a small screw on a flat or round part: `out` is the way it points. */
export function screw(b: MeshBuilder, at: Vec3, out: "x" | "y" | "z", side: 1 | -1, radius = 0.0022, height = 0.0011) {
  const place = (r: number, h: number, angle: number): Vec3 => {
    const [c, s] = [Math.cos(angle) * r, Math.sin(angle) * r];
    if (out === "x") return [at[0] + side * h, at[1] + c, at[2] + side * s];
    if (out === "y") return [at[0] + side * s, at[1] + side * h, at[2] + c];
    return [at[0] + c, at[1] + side * s, at[2] + side * h];
  };
  const axis: Vec3 = out === "x" ? [side, 0, 0] : out === "y" ? [0, side, 0] : [0, 0, side];
  const centre = b.vertex(place(0, height * 0.75, 0), axis, 0, 0);
  const count = 8;
  const first = b.vertexCount;
  for (let i = 0; i <= count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    const p = place(radius * 0.8, height, angle);
    const q = place(radius, height * 0.4, angle);
    const r = place(radius, -0.0004, angle);
    const flat = place(1, 0, angle).map((value, k) => value - at[k]) as Vec3;
    b.vertex(p, axis, 0, 0);
    b.vertex(q, flat, 0, 0);
    b.vertex(r, flat, 0, 0);
  }
  for (let i = 0; i < count; i += 1) {
    const [a, c] = [first + i * 3, first + i * 3 + 3];
    b.triangle(centre, a, c);
    b.triangle(a, a + 1, c + 1);
    b.triangle(a, c + 1, c);
    b.triangle(a + 1, a + 2, c + 2);
    b.triangle(a + 1, c + 2, c + 1);
  }
}

/** Outline of a small knob with ribs to grip it by, counter-clockwise. */
export const knurled = (radius: number, ribs: number) =>
  Array.from({ length: ribs * 2 }, (_, i): [number, number] => {
    const angle = (i / ribs) * Math.PI;
    const at = i % 2 === 0 ? radius : radius * 0.92;
    return [Math.cos(angle) * at, Math.sin(angle) * at];
  });

/** Outline of a plate with round corners, counter-clockwise. */
export function roundedBar(width: number, height: number, radius: number, steps = 3): Array<[number, number]> {
  const [x, y] = [width / 2 - radius, height / 2 - radius];
  return [[x, y], [-x, y], [-x, -y], [x, -y]].flatMap(([cx, cy], corner) =>
    Array.from({ length: steps + 1 }, (_, i): [number, number] => {
      const angle = ((corner + i / steps) * Math.PI) / 2;
      return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
    }),
  );
}
