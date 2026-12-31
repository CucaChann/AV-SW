/** Placement helpers: rows of wall washers, lights for art, and downlight grids. */
import { aimAt } from "../light/aiming";
import { dot } from "../light/lights";
import { elementSize } from "../model/placement";
import type { Element, Room, StudioDocument, Vec3, WallId } from "../model/types";
import { inches } from "../model/units";
import { holdInside, ring, wallAhead } from "../model/within";
import { along, distance, dot2, inward, minus, toward } from "../plan/geometry";
import { rectanglesIn } from "../plan/parts";
import type { Point } from "../plan/types";
import { ceilingHeightAt, elementFrame, headingOf, wallFrame, wallLength, wallNormal } from "../scene/frames";
import { roomOf } from "../scene/roomOf";
import { ceilingOver, shellOf, spaceNear, type Space } from "../scene/shell";
import { ART_AIMING_DEG, DOWNLIGHT_WALL_OFFSET_IN, WALL_WASH_SETBACK_IN, WALL_WASH_SPACING_RATIO } from "./rules";
import { beamWidth } from "./spacing";

export type Spot = { position: Vec3; tilt: number; heading: number };

/** Moves a ceiling position out of the cove trough, where nothing can be mounted. */
function clearOfTrough(room: Room, x: number, z: number): Point {
  const { ceiling, inner } = spaceNear(room, x, z);
  if (ceiling.type === "flat" || !inner) return [x, z];
  // How much room the edge between the two ceiling planes needs on each side.
  const outside = ceiling.type === "tray" ? 0.12 : 0;
  const inside = (ceiling.type === "tray" ? ceiling.trough : 0) + 0.12;
  return inner.reduce<Point>((p, a, i) => {
    const b = inner[(i + 1) % inner.length];
    const right = toward(a, b);
    const off = dot2(minus(p, a), inward(right));
    const beside = dot2(minus(p, a), right);
    if (off <= -outside || off >= inside || beside < -outside || beside > distance(a, b) + outside) return p;
    // The nearer side, except beside a floating panel, where the gap has no ceiling at all.
    const keepOut = ceiling.type === "tray" && off + outside < inside - off;
    return along(p, inward(right), (keepOut ? -outside : inside) - off);
  }, [x, z]);
}

const onCeiling = (room: Room, x: number, z: number): Vec3 => {
  const [cx, cz] = clearOfTrough(room, x, z);
  return [cx, ceilingHeightAt(room, cx, cz), cz];
};

export type WallWashOptions = {
  /** Distance from the wall, metres. */
  setback?: number;
  /** Widest spacing allowed, metres. */
  spacing?: number;
  /** Part of the wall to light, along it from its centre; the whole wall when left out. */
  from?: number;
  to?: number;
};

/** Even row of wall washers: half a space at each end, so the wash reaches the corners. */
export function wallWashRow(room: Room, wall: WallId, options: WallWashOptions = {}): { spots: Spot[]; setback: number; spacing: number } {
  const half = wallLength(room, wall) / 2;
  const from = Math.max(-half, options.from ?? -half);
  const to = Math.min(half, options.to ?? half);
  const setback = options.setback ?? inches(WALL_WASH_SETBACK_IN.value);
  const widest = options.spacing ?? setback * WALL_WASH_SPACING_RATIO.value;
  const length = Math.max(0.1, to - from);
  const count = Math.max(1, Math.ceil(length / widest - 1e-6));
  const spacing = length / count;
  const [nx, , nz] = wallNormal(room, wall);
  const heading = headingOf([-nx, 0, -nz]);
  const spots = Array.from({ length: count }, (_, i): Spot => {
    const { origin, z } = wallFrame(room, wall, from + spacing * (i + 0.5));
    // Not into the wall across, where the room is narrow or turns a corner.
    const start: Point = [origin[0] + z[0] * 0.01, origin[2] + z[2] * 0.01];
    const across = wallAhead(room, start, [z[0], z[2]])?.distance ?? Infinity;
    const off = Math.min(setback, Math.max(across / 2, across - 0.15));
    return { position: onCeiling(room, origin[0] + z[0] * off, origin[2] + z[2] * off), tilt: 0, heading };
  });
  return { spots, setback, spacing };
}

export type ArtLight = {
  spots: Spot[];
  /** From the lens to the middle of the piece, metres. */
  distance: number;
  /** Beam that covers the piece from there, degrees. */
  beamDeg: number;
  /** Two beams that cross. Without it, two lights have half of the piece each. */
  crossed: boolean;
};

/**
 * Lights for something on a wall, aimed at the height of its middle at the
 * recommended angle, or as far as the fixture tilts. Pieces too wide for one
 * accent beam get two with crossed beams. Crossing takes more tilt. Without it,
 * one light for each half is brighter and more even than two beams that land
 * low or cross halfway.
 */
export function artLights(document: StudioDocument, element: Element, maxTilt = 90, widestBeamDeg = 40): ArtLight | null {
  if (!element.wall) return null;
  const { room } = document;
  const size = elementSize(element, room);
  const { origin, x: right, z: out } = elementFrame(room, element);
  const middle: Vec3 = [origin[0], origin[1] + size.height / 2, origin[2]];
  // A light that can't tilt at all, such as a wall washer, stands where an aimed one would.
  const slope = Math.tan((Math.min(ART_AIMING_DEG.value, maxTilt || 90) * Math.PI) / 180);
  // In a narrow, tall room the other wall comes first.
  const across = wallAhead(room, [middle[0], middle[2]], [out[0], out[2]])?.distance ?? Infinity;
  const { height: low } = roomOf(room, element);
  const inRoom = (value: number) => Math.max(0.15, Math.min(across - 0.15, value));
  // The ceiling can step (coves), so the distance and the height settle together.
  let away = inRoom((low - middle[1]) * slope);
  let height = low;
  for (let i = 0; i < 4; i += 1) {
    const [, y] = onCeiling(room, middle[0] + out[0] * away, middle[2] + out[2] * away);
    height = y;
    away = inRoom((height - middle[1]) * slope);
  }
  const place = (offset: number, aim: number): Spot => {
    const position = onCeiling(room, middle[0] + out[0] * away + right[0] * offset, middle[2] + out[2] * away + right[2] * offset);
    const target: Vec3 = [middle[0] + right[0] * aim, middle[1], middle[2] + right[2] * aim];
    return { position, ...aimAt(position, [0, -1, 0], target) };
  };
  const pair = (offset: number, aim: number) => [place(-offset, -aim), place(offset, aim)];
  const reaches = (lights: Spot[]) => lights.every(({ tilt }) => tilt <= maxTilt + 0.01);

  const two = size.width > beamWidth(Math.hypot(away, height - middle[1]), widestBeamDeg);
  const half = size.width * 0.28;
  const spread = Math.min(half, 0.75);
  const crossing = pair(spread, -spread * 0.55);
  const crossed = two && reaches(crossing);
  const ahead = () => (two ? pair(half, half) : [place(0, 0)]);
  let spots = crossed ? crossing : ahead();
  // Moving out of a cove's trough can take a light too far for its tilt. Then it goes on the wall's side of the trough.
  while (maxTilt > 0 && !reaches(spots) && away > 0.15) {
    away = inRoom(away - 0.05);
    spots = ahead();
  }

  const { position } = spots[0];
  const distance = Math.hypot(dot(position, out) - dot(middle, out), position[1] - middle[1]);
  const beamFor = (width: number) => (2 * Math.atan(width / 2 / distance) * 180) / Math.PI;
  const beamDeg = beamFor(Math.max(two ? size.width * 0.66 : size.width, size.height * 0.8));
  return { spots: spots.map((spot) => ({ ...spot, tilt: Math.min(maxTilt, spot.tilt) })), distance, beamDeg, crossed };
}

/** How far lights are tilted, for telling: crossed beams, coves and the fixture's own limit all change it. */
export function tiltRange(lights: ReadonlyArray<{ tilt: number }>): string {
  const tilts = lights.map(({ tilt }) => Math.round(tilt));
  const [low, high] = [Math.min(...tilts), Math.max(...tilts)];
  return low === high ? `${low}°` : `${low}° to ${high}°`;
}

export type GridOptions = {
  /** Widest even spacing in mounting heights, from the fixture's own light distribution. */
  criterion: number;
  columns?: number;
  rows?: number;
  /** Which room of a floor; the only one when left out. */
  space?: Space;
};

export type Grid = {
  spots: Spot[];
  /** Of the room's largest part. */
  columns: number;
  rows: number;
  /** Distance between fixtures across and along the room, metres; 0 with a single one. */
  spacing: [number, number];
  /** Widest spacing that keeps the light even, metres. */
  widest: number;
};

/** From the ceiling down to the surface that is lit, metres. */
export const mountingHeight = ({ view }: StudioDocument, space: Space) => Math.max(0.5, ceilingOver(space, ...space.middle) - view.workPlane);

/** Even grid of downlights for a whole room. One that isn't a rectangle gets a grid for each of its parts. */
export function downlightGrid(document: StudioDocument, options: GridOptions): Grid {
  const { room } = document;
  const space = options.space ?? shellOf(room).spaces[0];
  const widest = Math.max(0.6, options.criterion * mountingHeight(document, space));
  const offset = inches(DOWNLIGHT_WALL_OFFSET_IN.value);
  const axis = (length: number, wanted: number | undefined) => {
    const free = Math.max(0, length - offset * 2);
    // A third of a space too much is better left along the walls than filled with one more row.
    const count = Math.max(1, wanted ?? Math.ceil(length / widest - 0.35));
    if (count === 1 || free === 0) return { count: 1, spacing: 0, at: [0] };
    // Otherwise half a space to the walls, when that is far enough from them.
    const spacing = Math.min(length / count, free / (count - 1), wanted ? Infinity : widest);
    return { count, spacing, at: Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * spacing) };
  };
  const grids = rectanglesIn(space.outline, space.holes).map(({ middle, right, width, depth }) => {
    const [across, down] = [axis(width, options.columns), axis(depth, options.rows)];
    const spots = down.at.flatMap((z) =>
      across.at.map((x): Spot => {
        const at = along(along(middle, right, x), inward(right), z);
        return { position: onCeiling(room, ...holdInside(room, at, ring(0.1), space.middle)), tilt: 0, heading: 0 };
      }),
    );
    return { spots, columns: across.count, rows: down.count, spacing: [across.spacing, down.spacing] as [number, number] };
  });
  // Where two parts meet, their rows can come out side by side.
  const spots = grids.flatMap((grid) => grid.spots).filter(({ position }, i, all) => !all.slice(0, i).some((other) => Math.hypot(position[0] - other.position[0], position[2] - other.position[2]) < 0.45));
  const [{ columns, rows, spacing }] = grids;
  return { spots, columns, rows, spacing, widest };
}
