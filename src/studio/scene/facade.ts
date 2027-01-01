/**
 * The outside of a home, as its own windows show it: around a notch or a
 * courtyard one looks from a room at the outer walls of another. A plain
 * rectangle never sees itself, so nothing is built for it.
 */
import type { Element, StudioDocument } from "../model/types";
import { dot2, minus } from "../plan/geometry";
import type { Point } from "../plan/types";
import { getElementDefinition } from "./elements";
import { paramValue } from "./elements/builder";
import { reveal, WINDOW_DEPTH } from "./elements/openings";
import { faceFrame } from "./frames";
import { MeshBuilder, WORLD_FRAME, type MeshData } from "./meshBuilder";
import { behindWall, shellOf, type Face } from "./shell";
import type { Opening } from "./types";

export type FacadePart = {
  face: Face;
  /** The outer walls that face it: they keep sun and sky off, and have the windows it is seen from. */
  across: Face[];
  /** Doors, and the metal on the edge of the roof, are trim. */
  kind: "wall" | "reveal" | "trim";
  /** One past its last corner. */
  to: number;
};
export type Facade = MeshData & {
  /** What the corners belong to, in order. */
  parts: FacadePart[];
  /** For every corner the share of the sky's light that the rest of the home leaves. */
  open: Float32Array;
};

/** Walls go on above the ceilings, as high as the roof and the edge around it, metres. */
const ROOF = 0.35;
const CAPPING = 0.08;
/** They reach down to the ground, a step below the floors. */
const GROUND = -0.15;
/** Fine enough for the edge of a shadow. */
const STEP = 0.15;
/** How far doors and capping stand out. */
const PROUD = 0.012;

/** Garage doors hang in front of the wall, which isn't cut for them. */
function garageDoor(element: Element): Opening[] {
  const { kind, wall, along, elevation } = element;
  if (kind !== "garage-door" || !wall) return [];
  const [width, height] = ["width", "height"].map((key) => paramValue(getElementDefinition(kind)!, element, key));
  return [{ wall, u0: along - width / 2, u1: along + width / 2, v0: elevation, v1: elevation + height, window: false, through: true }];
}

const isBefore = ({ a, normal }: Face, p: Point) => dot2(minus(p, a), normal) > 0.05;
const facing = (one: Face, other: Face) => [one.a, one.b].some((p) => isBefore(other, p)) && [other.a, other.b].some((p) => isBefore(one, p));

/** Null where no window can show any of it. */
export function facadeOf({ room, elements }: Pick<StudioDocument, "room" | "elements">, openings: readonly Opening[]): Facade | null {
  const { plan } = room;
  const { outer, faces } = shellOf(room);
  const seen = outer.map((face) => ({ face, across: outer.filter((other) => facing(face, other)) })).filter(({ across }) => across.length > 0);
  if (!plan || seen.length === 0) return null;

  const outdoors = [...openings.filter(({ through, depth }) => through && depth === undefined), ...elements.flatMap(garageDoor)];
  const builder = new MeshBuilder();
  const parts: FacadePart[] = [];
  for (const { face, across } of seen) {
    const done = (kind: FacadePart["kind"]) => {
      if (builder.vertexCount > (parts[parts.length - 1]?.to ?? 0)) parts.push({ face, across, kind, to: builder.vertexCount });
    };
    const { length, height } = face;
    const wall = builder.placed(faceFrame(face));
    const holes = outdoors.flatMap(({ wall: inside, u0, u1, v0, v1, window }) => {
      const own = faces.get(inside);
      const met = own && behindWall(plan, own, u0, u1, face);
      return met ? [{ left: met.u0, wide: met.u1 - met.u0, low: v0, high: v1, depth: met.depth, window }] : [];
    });
    const windows = holes.filter(({ window }) => window);
    const cut = windows.map(({ left, wide, low, high }) => ({ u0: left + length / 2, u1: left + wide + length / 2, v0: low - GROUND, v1: high - GROUND }));
    wall.quad([-length / 2, GROUND, 0], [length, 0, 0], [0, height + ROOF - GROUND, 0], { step: STEP, holes: cut });
    done("wall");
    for (const { left, wide, low, high, depth } of windows) {
      if (depth > WINDOW_DEPTH) reveal(wall.placed({ ...WORLD_FRAME, origin: [left + wide / 2, low, 0] }), wide, high - low, depth - WINDOW_DEPTH, STEP);
    }
    done("reveal");
    wall.quad([-length / 2, height + ROOF - CAPPING, PROUD], [length, 0, 0], [0, CAPPING, 0], { step: 1 });
    for (const { left, wide, low, high, window } of holes) if (!window) wall.quad([left, low, PROUD], [wide, 0, 0], [0, high - low, 0], { step: 1 });
    done("trim");
  }
  const mesh = builder.build();
  const open = new Float32Array(mesh.positions.length / 3);
  let corner = 0;
  for (const part of parts) for (; corner < part.to; corner += 1) open[corner] = openSky(part, ...placeOn(part.face, mesh.positions, corner));
  return { ...mesh, parts, open };
}

/** Metres from the left end of its wall, a hair inside both ends, and height. */
export function placeOn({ a, right, length }: Face, positions: Float32Array, corner: number): [along: number, height: number] {
  const [x, y, z] = positions.subarray(corner * 3, corner * 3 + 3);
  return [Math.min(length - 0.01, Math.max(0.01, (x - a[0]) * right[0] + (z - a[1]) * right[1])), y];
}

type Place = Pick<FacadePart, "face" | "across">;

/** Tells of each outer wall that a level line from a place on one of them crosses how far off it is, and how high it reaches. */
function crossed({ face: { a, right, normal }, across: walls }: Place, along: number, [dx, dz]: Point, each: (far: number, top: number) => void) {
  // A little in front of its own wall.
  const [x, z] = [0, 1].map((k) => a[k] + right[k] * along + normal[k] * 0.01);
  for (const wall of walls) {
    const [sx, sz] = [wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]];
    const [fx, fz] = [wall.a[0] - x, wall.a[1] - z];
    const across = dx * sz - dz * sx;
    if (Math.abs(across) < 1e-9) continue;
    const far = (fx * sz - fz * sx) / across;
    const share = (fx * dz - fz * dx) / across;
    if (far > 0 && share >= 0 && share <= 1) each(far, wall.height + ROOF);
  }
}

/** Whether the rest of the home leaves the way free toward the sun or the moon, from a place on an outer wall: metres from its left end, and height. */
export function seesSun(place: Place, along: number, height: number, [x, y, z]: readonly number[]) {
  const level = Math.hypot(x, z);
  let free = true;
  if (level > 1e-6) {
    crossed(place, along, [x / level, z / level], (far, top) => {
      if (height + (far * y) / level < top) free = false;
    });
  }
  return free;
}

/** Looks around in this many directions. */
const DIRECTIONS = 12;

/** Share of the light of an even sky that a place on an outer wall gets past the rest of the home. */
export function openSky(place: Place, along: number, height: number) {
  const { right, normal } = place.face;
  let [open, all] = [0, 0];
  for (let i = 0; i < DIRECTIONS; i += 1) {
    const angle = ((i + 0.5) / DIRECTIONS - 0.5) * Math.PI;
    const [ahead, aside] = [Math.cos(angle), Math.sin(angle)];
    let horizon = 0;
    crossed(place, along, [normal[0] * ahead + right[0] * aside, normal[1] * ahead + right[1] * aside], (far, top) => {
      horizon = Math.max(horizon, Math.atan2(top - height, far));
    });
    all += ahead;
    open += ahead * (1 - (2 / Math.PI) * (horizon + Math.sin(horizon) * Math.cos(horizon)));
  }
  return open / all;
}
