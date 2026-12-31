/** Long pieces with a profile: frames, casings, sills, baseboards. */
import type { Vec3 } from "../model/types";
import { gridLines, type MeshBuilder } from "./meshBuilder";

/** A point across a piece: how far in from its outer edge, and how far to the front. */
export type ProfilePoint = readonly [inward: number, front: number];

/**
 * The outline of a piece in section, as far as it can be seen. Walked from the
 * outer edge inward, the open air is on the left.
 */
export type Profile = readonly ProfilePoint[];

/** The axes of a piece: along it, inward and to the front, each at a right angle to the one before. */
export type Lie = { start: Vec3; along: Vec3; inward: Vec3; front: Vec3; length: number };

export type RunOptions = {
  step?: number;
  /** Corners of the profile are eased this much. */
  soft?: number;
  /** How much shorter the piece is at its two ends, for a point of the profile: a mitre. */
  cut?: [(point: ProfilePoint) => number, (point: ProfilePoint) => number];
  /** Where in its board the piece starts, so that no two have the same grain. */
  uv?: [number, number];
};

/** Corners bent less than this are round, not sharp. */
const SMOOTH = Math.cos((40 * Math.PI) / 180);

type Row = { point: ProfilePoint; normal: [number, number]; at: number; open: boolean };

/** Rows of corners along a piece; `open` ones don't join the row before. */
function rowsAlong(profile: Profile, soft: number): Row[] {
  const sides = profile.slice(1).map(([a, b], i) => {
    const [da, db] = [a - profile[i][0], b - profile[i][1]];
    const long = Math.hypot(da, db);
    return { long, way: [da / long, db / long] as const, normal: [-db / long, da / long] as [number, number] };
  });
  const rows: Row[] = [{ point: profile[0], normal: sides[0].normal, at: 0, open: true }];
  let at = 0;
  sides.forEach((side, i) => {
    at += side.long;
    const next = sides[i + 1];
    const [a, b] = profile[i + 1];
    if (!next) {
      rows.push({ point: [a, b], normal: side.normal, at, open: false });
      return;
    }
    if (side.normal[0] * next.normal[0] + side.normal[1] * next.normal[1] > SMOOTH) {
      const [x, y] = [side.normal[0] + next.normal[0], side.normal[1] + next.normal[1]];
      const long = Math.hypot(x, y);
      rows.push({ point: [a, b], normal: [x / long, y / long], at, open: false });
      return;
    }
    const r = Math.min(soft, side.long / 2.1, next.long / 2.1);
    rows.push({ point: [a - side.way[0] * r, b - side.way[1] * r], normal: side.normal, at: at - r, open: false });
    rows.push({ point: [a + next.way[0] * r, b + next.way[1] * r], normal: next.normal, at: at + r, open: r < 1e-6 });
  });
  return rows;
}

/** One straight piece. Where its profile turns a corner, the two faces share a slanted edge, which costs nothing. */
export function runProfile(builder: MeshBuilder, profile: Profile, { start, along, inward, front, length }: Lie, options: RunOptions = {}) {
  if (length < 1e-4) return;
  const { step = 0.2, soft = 0, cut, uv = [0, 0] } = options;
  const lines = gridLines(length, step);
  const place = ([a, b]: ProfilePoint, s: number): Vec3 =>
    [0, 1, 2].map((k) => start[k] + along[k] * s + inward[k] * a + front[k] * b) as Vec3;
  let before = -1;
  for (const { point, normal, at, open } of rowsAlong(profile, soft)) {
    const from = cut ? cut[0](point) : 0;
    const to = length - (cut ? cut[1](point) : 0);
    const n = [0, 1, 2].map((k) => inward[k] * normal[0] + front[k] * normal[1]) as Vec3;
    let first = -1;
    for (const line of lines) {
      const s = from + ((to - from) * line) / length;
      const index = builder.vertex(place(point, s), n, at + uv[0], s + uv[1]);
      if (first < 0) first = index;
    }
    if (!open) {
      for (let i = 0; i + 1 < lines.length; i += 1) {
        const [a, b] = [before + i, first + i];
        builder.triangle(a, a + 1, b + 1);
        builder.triangle(a, b + 1, b);
      }
    }
    before = first;
  }
}

/** Closes the end of a piece. `base` is a point that all of the profile can be seen from. */
export function capProfile(builder: MeshBuilder, profile: Profile, { start, along, inward, front, length }: Lie, end: "start" | "end", base: ProfilePoint = [0, 0]) {
  const s = end === "start" ? 0 : length;
  const n = along.map((value) => (end === "start" ? -value : value)) as Vec3;
  const corner = ([a, b]: ProfilePoint) =>
    builder.vertex([0, 1, 2].map((k) => start[k] + along[k] * s + inward[k] * a + front[k] * b) as Vec3, n, a, b);
  const middle = corner(base);
  const corners = profile.map(corner);
  for (let i = 0; i + 1 < corners.length; i += 1) {
    if (end === "start") builder.triangle(middle, corners[i], corners[i + 1]);
    else builder.triangle(middle, corners[i + 1], corners[i]);
  }
}

export type Side = "bottom" | "right" | "top" | "left";
const SIDES: readonly Side[] = ["bottom", "right", "top", "left"];

/** Outer edges of something framed. */
export type Edges = { x0: number; x1: number; y0: number; y1: number };

/** The same edges, all moved inward. */
export const within = ({ x0, x1, y0, y1 }: Edges, by: number): Edges => ({ x0: x0 + by, x1: x1 - by, y0: y0 + by, y1: y1 - by });

/**
 * A frame around a rectangle that faces +z, mitred where two sides meet. The
 * profile is measured inward from the outer edges, its front along z. A side
 * without a neighbor ends square.
 */
export function frameProfile(
  builder: MeshBuilder,
  { x0, x1, y0, y1 }: Edges,
  profile: Profile,
  { sides = SIDES, random, ...options }: Pick<RunOptions, "step" | "soft"> & { sides?: readonly Side[]; random?: () => number } = {},
) {
  const [w, h] = [x1 - x0, y1 - y0];
  const front: Vec3 = [0, 0, 1];
  const lies: Record<Side, Lie> = {
    bottom: { start: [x0, y0, 0], along: [1, 0, 0], inward: [0, 1, 0], front, length: w },
    right: { start: [x1, y0, 0], along: [0, 1, 0], inward: [-1, 0, 0], front, length: h },
    top: { start: [x1, y1, 0], along: [-1, 0, 0], inward: [0, -1, 0], front, length: w },
    left: { start: [x0, y1, 0], along: [0, -1, 0], inward: [1, 0, 0], front, length: h },
  };
  const mitre = ([inward]: ProfilePoint) => inward;
  const square = () => 0;
  for (const side of sides) {
    const i = SIDES.indexOf(side);
    const meets = (other: number) => (sides.includes(SIDES[(i + other) % 4]) ? mitre : square);
    runProfile(builder, profile, lies[side], { ...options, cut: [meets(3), meets(1)], uv: random ? [random() * 7, random() * 7] : undefined });
  }
}
