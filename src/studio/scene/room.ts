/** Floor, walls and ceiling, including cove and floating ceilings. */
import type { Room, SurfaceId, Vec3, WallId } from "../model/types";
import { WALLS } from "../model/types";
import { rowsOf } from "./finishes";
import { wallFrame, wallHeight, wallLength } from "./frames";
import { MeshBuilder, type BoxFace, type Rect } from "./meshBuilder";
import type { LightSlot, Opening, SceneMesh } from "./types";

/** Light is resolved at this grid size on each surface, metres. */
const FLOOR_STEP = 0.045;
const WALL_STEP = 0.055;
const CEILING_STEP = 0.09;
const COVE_STEP = 0.05;

const BASEBOARD_HEIGHT = 0.12;
const BASEBOARD_DEPTH = 0.014;
const BASEBOARD_EDGE = 0.0025;
/** Thickness of the front lip that hides cove light. */
const LIP_THICKNESS = 0.02;
const TROUGH_FLOOR = 0.015;
/** Height of a strip's lens above the surface it sits on. */
const LENS_LIFT = 0.012;

export function buildRoom(room: Room, openings: Opening[]) {
  const meshes: SceneMesh[] = [];
  const slots: LightSlot[] = [];
  const { width: w, depth: d, height: h, finishes } = room;
  const hw = w / 2;
  const hd = d / 2;

  const add = (id: string, surface: SurfaceId, builder: MeshBuilder, options: Partial<SceneMesh> = {}) => {
    if (builder.empty) return;
    meshes.push({
      ...builder.build(),
      id: `room/${id}`,
      owner: { kind: "surface", id: surface },
      finish: finishes[surface],
      occludes: true,
      receives: true,
      cellSize: 0.17,
      ...options,
    });
  };

  // Boards run along the longer side of the room.
  add(
    "floor",
    "floor",
    new MeshBuilder(undefined, { seed: "floor", rows: rowsOf(finishes.floor) }).quad([-hw, 0, hd], [w, 0, 0], [0, 0, -d], {
      step: FLOOR_STEP,
      turnGrain: w > d,
    }),
  );

  for (const wall of WALLS) {
    const length = wallLength(room, wall);
    const top = wallHeight(room);
    const holes: Rect[] = openings
      .filter((opening) => opening.wall === wall)
      .map((o) => ({ u0: o.u0 + length / 2, u1: o.u1 + length / 2, v0: o.v0, v1: o.v1 }));
    const builder = new MeshBuilder(wallFrame(room, wall), { seed: wall, rows: rowsOf(finishes[wall]) });
    builder.quad([-length / 2, 0, 0], [length, 0, 0], [0, top, 0], { step: WALL_STEP, holes });
    add(wall, wall, builder, { hideBehind: wall });

    if (room.baseboard) {
      const board = new MeshBuilder(wallFrame(room, wall));
      // In the corners, two boards end against the other two.
      const short = wall === "east" || wall === "west" ? BASEBOARD_DEPTH : 0;
      for (const [from, to] of gapsBetween(length, holes.filter((hole) => hole.v0 < BASEBOARD_HEIGHT))) {
        const ends: BoxFace[] = [...(from < 0.001 ? (["-x"] as const) : []), ...(to > length - 0.001 ? (["+x"] as const) : [])];
        const x0 = Math.max(from, short) - length / 2;
        const x1 = Math.min(to, length - short) - length / 2;
        board.box([x0, 0, 0], [x1, BASEBOARD_HEIGHT, BASEBOARD_DEPTH], { step: 0.12, bevel: BASEBOARD_EDGE, skip: ["-z", "-y", ...ends] });
      }
      add(`${wall}-baseboard`, wall, board, { finish: "lacquer-white", hideBehind: wall });
    }
  }

  const ceiling = (id: string, builder: MeshBuilder, options: Partial<SceneMesh> = {}) =>
    add(id, "ceiling", builder, { hideBehind: "ceiling", ...options });
  /** Horizontal rectangle facing down. */
  const downQuad = (x0: number, x1: number, z0: number, z1: number, y: number, step: number, holes?: Rect[]) =>
    new MeshBuilder().quad([x0, y, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], { step, holes });

  const spec = room.ceiling;
  if (spec.type === "flat") {
    ceiling("ceiling", downQuad(-hw, hw, -hd, hd, h, CEILING_STEP));
  } else if (spec.type === "tray") {
    const border = Math.min(spec.border, hw - 0.4, hd - 0.4);
    const trough = Math.min(spec.trough, border - 0.05);
    const ix = hw - border;
    const iz = hd - border;
    const rx = ix + trough;
    const rz = iz + trough;
    const top = h + spec.rise;
    const base = h + TROUGH_FLOOR;

    ceiling("soffit", downQuad(-hw, hw, -hd, hd, h, CEILING_STEP, [{ u0: border, u1: w - border, v0: border, v1: d - border }]));
    ceiling("raised", downQuad(-rx, rx, -rz, rz, top, COVE_STEP), { cellSize: 0.14 });

    const cove = new MeshBuilder();
    const lipTop = h + spec.lip;
    // Lip around the opening: visible from the room on its inner face, dark side toward the strip.
    for (const s of [1, -1]) {
      const near = (value: number) => Math.min(s * value, s * (value + LIP_THICKNESS));
      const far = (value: number) => Math.max(s * value, s * (value + LIP_THICKNESS));
      cove.box([-ix - LIP_THICKNESS, h, near(iz)], [ix + LIP_THICKNESS, lipTop, far(iz)], { step: 0.05 });
      cove.box([near(ix), h, -iz], [far(ix), lipTop, iz], { step: 0.05 });
    }
    ceiling("cove-lip", cove, { cellSize: 0.1 });

    // Trough floor, seen only by the light itself.
    const floor = new MeshBuilder().quad([-rx, base, rz], [rx * 2, 0, 0], [0, 0, -rz * 2], {
      step: 0.06,
      holes: [{ u0: trough, u1: rx * 2 - trough, v0: trough, v1: rz * 2 - trough }],
    });
    ceiling("cove-trough", floor, { cellSize: 0.1 });

    // Riser from the trough up to the raised ceiling.
    const riser = new MeshBuilder();
    const rise = top - base;
    riser.quad([-rx, base, -rz], [rx * 2, 0, 0], [0, rise, 0], { step: COVE_STEP });
    riser.quad([rx, base, rz], [-rx * 2, 0, 0], [0, rise, 0], { step: COVE_STEP });
    riser.quad([rx, base, -rz], [0, 0, rz * 2], [0, rise, 0], { step: COVE_STEP });
    riser.quad([-rx, base, rz], [0, 0, -rz * 2], [0, rise, 0], { step: COVE_STEP });
    ceiling("cove-riser", riser, { cellSize: 0.1 });

    const y = base + LENS_LIFT;
    const sx = ix + trough * 0.55;
    const sz = iz + trough * 0.55;
    slots.push(...ring("cove", "Cove", sx, sz, y, () => [0, 1, 0]));
  } else {
    const gap = Math.min(spec.gap, hw - 0.4, hd - 0.4);
    const ix = hw - gap;
    const iz = hd - gap;
    const slab = h + spec.drop;
    const thickness = Math.min(0.1, spec.drop * 0.5);
    ceiling("panel", downQuad(-ix, ix, -iz, iz, h, CEILING_STEP));
    const edges = new MeshBuilder();
    edges.quad([-ix, h, iz], [ix * 2, 0, 0], [0, thickness, 0], { step: 0.05 });
    edges.quad([ix, h, -iz], [-ix * 2, 0, 0], [0, thickness, 0], { step: 0.05 });
    edges.quad([ix, h, iz], [0, 0, -iz * 2], [0, thickness, 0], { step: 0.05 });
    edges.quad([-ix, h, -iz], [0, 0, iz * 2], [0, thickness, 0], { step: 0.05 });
    edges.quad([-ix, h + thickness, iz], [ix * 2, 0, 0], [0, 0, -iz * 2], { step: 0.25 });
    ceiling("panel-edge", edges, { cellSize: 0.12 });
    ceiling("slab", downQuad(-hw, hw, -hd, hd, slab, 0.07), { cellSize: 0.12 });
    slots.push(...ring("perimeter", "Perimeter slot", hw - gap / 2, hd - gap / 2, slab - LENS_LIFT, () => [0, -1, 0]));
  }

  return { meshes, slots };
}

const SIDE_NAMES: Record<WallId, string> = { north: "north side", east: "east side", south: "south side", west: "west side" };

/**
 * Four slots around a rectangle, each running left to right as seen from the
 * middle of the room. A cove and a floating ceiling use the same names, so
 * light stays in when one is changed for the other.
 */
function ring(
  kind: "cove" | "perimeter",
  label: string,
  x: number,
  z: number,
  y: number,
  normal: (wall: WallId) => Vec3,
): LightSlot[] {
  const corners: Record<WallId, [Vec3, Vec3]> = {
    north: [[-x, y, -z], [x, y, -z]],
    east: [[x, y, -z], [x, y, z]],
    south: [[x, y, z], [-x, y, z]],
    west: [[-x, y, z], [-x, y, -z]],
  };
  return WALLS.map((wall) => ({
    id: `room/ceiling-${wall}`,
    ownerId: "room",
    kind,
    label: `${label}, ${SIDE_NAMES[wall]}`,
    start: corners[wall][0],
    end: corners[wall][1],
    normal: normal(wall),
  }));
}

/** Stretches of a wall not covered by holes, for baseboards. */
function gapsBetween(length: number, holes: Rect[]): Array<[number, number]> {
  const sorted = [...holes].sort((a, b) => a.u0 - b.u0);
  const gaps: Array<[number, number]> = [];
  let from = 0;
  for (const hole of sorted) {
    if (hole.u0 > from + 0.01) gaps.push([from, Math.min(length, hole.u0)]);
    from = Math.max(from, hole.u1);
  }
  if (from < length - 0.01) gaps.push([from, length]);
  return gaps;
}
