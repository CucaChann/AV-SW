/** Placement helpers: rows of wall washers, lights for art, and downlight grids. */
import { aimAt } from "../light/aiming";
import { elementSize } from "../model/placement";
import type { Element, Room, StudioDocument, Vec3, WallId } from "../model/types";
import { inches } from "../model/units";
import { ceilingHeightAt, elementFrame, headingOf, wallFrame, wallLength, wallNormal } from "../scene/frames";
import { ART_AIMING_DEG, DOWNLIGHT_WALL_OFFSET_IN, WALL_WASH_SETBACK_IN, WALL_WASH_SPACING_RATIO } from "./rules";
import { beamWidth } from "./spacing";

export type Spot = { position: Vec3; tilt: number; heading: number };

/** Moves a ceiling position out of the cove trough, where nothing can be mounted. */
function clearOfTrough(room: Room, x: number, z: number): [number, number] {
  const { ceiling } = room;
  if (ceiling.type === "flat") return [x, z];
  // Edge between the two ceiling planes, and how much room it needs on each side.
  const edge = ceiling.type === "tray" ? ceiling.border : ceiling.gap;
  const outside = ceiling.type === "tray" ? 0.12 : 0;
  const inside = (ceiling.type === "tray" ? ceiling.trough : 0) + 0.12;
  const settle = (value: number, half: number) => {
    const inset = half - Math.abs(value);
    if (inset <= edge - outside || inset >= edge + inside) return value;
    // The nearer side, except beside a floating panel, where the gap has no ceiling at all.
    const keepOut = ceiling.type === "tray" && inset - (edge - outside) < edge + inside - inset;
    return Math.sign(value || 1) * (half - (keepOut ? edge - outside : edge + inside));
  };
  return [settle(x, room.width / 2), settle(z, room.depth / 2)];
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
  const toward = wallNormal(wall);
  const heading = headingOf([-toward[0], 0, -toward[2]]);
  const spots = Array.from({ length: count }, (_, i): Spot => {
    const { origin, z } = wallFrame(room, wall, from + spacing * (i + 0.5));
    return { position: onCeiling(room, origin[0] + z[0] * setback, origin[2] + z[2] * setback), tilt: 0, heading };
  });
  return { spots, setback, spacing };
}

export type ArtLight = {
  spots: Spot[];
  /** From the lens to the middle of the piece, metres. */
  distance: number;
  /** Beam that covers the piece from there, degrees. */
  beamDeg: number;
};

/**
 * Lights for something on a wall, aimed at its middle at the recommended angle.
 * Pieces too wide for one accent beam get two with crossed beams.
 */
export function artLights(document: StudioDocument, element: Element, widestBeamDeg = 40): ArtLight | null {
  if (!element.wall) return null;
  const { room } = document;
  const size = elementSize(element, room);
  const { origin, x: right, z: out } = elementFrame(room, element);
  const middle: Vec3 = [origin[0], origin[1] + size.height / 2, origin[2]];
  const slope = Math.tan((ART_AIMING_DEG.value * Math.PI) / 180);
  // The ceiling can step (coves), so the distance and the height settle together.
  let away = (room.height - middle[1]) * slope;
  let height = room.height;
  for (let i = 0; i < 4; i += 1) {
    const [, y] = onCeiling(room, middle[0] + out[0] * away, middle[2] + out[2] * away);
    height = y;
    away = Math.max(0.15, (height - middle[1]) * slope);
  }
  const distance = Math.hypot(away, height - middle[1]);
  const beamFor = (width: number) => (2 * Math.atan(width / 2 / distance) * 180) / Math.PI;
  const two = size.width > beamWidth(distance, widestBeamDeg);
  const beamDeg = beamFor(Math.max(two ? size.width * 0.66 : size.width, size.height * 0.8));
  const place = (offset: number, aim: number): Spot => {
    const position = onCeiling(room, middle[0] + out[0] * away + right[0] * offset, middle[2] + out[2] * away + right[2] * offset);
    const target: Vec3 = [middle[0] + right[0] * aim, middle[1], middle[2] + right[2] * aim];
    return { position, ...aimAt(position, [0, -1, 0], target) };
  };
  const spread = Math.min(size.width * 0.28, 0.75);
  const spots = two ? [place(-spread, spread * 0.55), place(spread, -spread * 0.55)] : [place(0, 0)];
  return { spots, distance, beamDeg };
}

export type GridOptions = {
  /** Widest even spacing in mounting heights, from the fixture's own light distribution. */
  criterion: number;
  columns?: number;
  rows?: number;
};

export type Grid = {
  spots: Spot[];
  columns: number;
  rows: number;
  /** Distance between fixtures across and along the room, metres; 0 with a single one. */
  spacing: [number, number];
  /** Widest spacing that keeps the light even, metres. */
  widest: number;
};

/** Even grid of downlights for the whole room. */
export function downlightGrid(document: StudioDocument, options: GridOptions): Grid {
  const { room, view } = document;
  const mounting = Math.max(0.5, ceilingHeightAt(room, 0, 0) - view.workPlane);
  const widest = Math.max(0.6, options.criterion * mounting);
  const offset = inches(DOWNLIGHT_WALL_OFFSET_IN.value);
  const axis = (length: number, wanted: number | undefined) => {
    const free = Math.max(0, length - offset * 2);
    const count = Math.max(1, wanted ?? Math.ceil(length / widest - 0.35));
    if (count === 1 || free === 0) return { count: 1, spacing: 0, at: [0] };
    // Half a space to the walls when that is far enough from them.
    const spacing = Math.min(length / count, free / (count - 1));
    return { count, spacing, at: Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * spacing) };
  };
  const across = axis(room.width, options.columns);
  const along = axis(room.depth, options.rows);
  const spots = along.at.flatMap((z) => across.at.map((x): Spot => ({ position: onCeiling(room, x, z), tilt: 0, heading: 0 })));
  return { spots, columns: across.count, rows: along.count, spacing: [across.spacing, along.spacing], widest };
}
