/** Floor, walls and ceiling, including cove and floating ceilings. */
import type { Room, SurfaceId, Vec3, WallId } from "../model/types";
import { WALLS } from "../model/types";
import { rowsOf } from "./finishes";
import { wallFrame, wallHeight, wallLength } from "./frames";
import { MeshBuilder, turned, type Rect } from "./meshBuilder";
import { capProfile, frameProfile, runProfile, type Lie, type Profile, type ProfilePoint } from "./moulding";
import { collect, type Parts } from "./parts";
import { buildPlan, gapsBetween } from "./planRoom";
import { hasPlan } from "./shell";
import type { LightSlot, Opening, SceneMesh } from "./types";

/** Light is resolved at this grid size on each surface, metres. */
const FLOOR_STEP = 0.045;
const WALL_STEP = 0.055;
const CEILING_STEP = 0.09;
const COVE_STEP = 0.05;

const BASEBOARD_HEIGHT = 0.12;
/**
 * From the floor up: a flat board, a soft slope toward the wall, and the bead of caulk that closes it.
 * The slope is tall enough to stay one calm line from across the room.
 */
const BASEBOARD: Profile = [[0, 0.014], [0.1, 0.014], [0.1055, 0.0125], [0.1165, 0.0075], [BASEBOARD_HEIGHT - 0.0006, 0.0048], [BASEBOARD_HEIGHT, 0.0025], [BASEBOARD_HEIGHT + 0.002, 0]];
/** Thickness of the front lip that hides cove light. */
const LIP_THICKNESS = 0.02;
/** The plaster corner below that lip is eased this much. */
const LIP_EDGE = 0.003;
const TROUGH_FLOOR = 0.015;
/** Height of a strip's lens above the surface it sits on. */
const LENS_LIFT = 0.012;

/** `last` holds what was built for the same room before, and takes what is built now. */
export function buildRoom(room: Room, openings: Opening[], last: Parts = new Map()) {
  if (hasPlan(room)) return buildPlan(room, openings, { baseboard: BASEBOARD, baseboardHeight: BASEBOARD_HEIGHT }, last);
  const { meshes, slots, part } = collect(last);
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
  part("floor", null, () =>
    add(
      "floor",
      "floor",
      new MeshBuilder(undefined, { seed: "floor", rows: rowsOf(finishes.floor) }).quad([-hw, 0, hd], [w, 0, 0], [0, 0, -d], {
        step: FLOOR_STEP,
        turnGrain: w > d,
      }),
    ),
  );

  for (const wall of WALLS) {
    const length = wallLength(room, wall);
    const top = wallHeight(room);
    const holes: Rect[] = openings
      .filter((opening) => opening.wall === wall)
      .map((o) => ({ u0: o.u0 + length / 2, u1: o.u1 + length / 2, v0: o.v0, v1: o.v1 }));
    part(wall, holes, () => {
      const builder = new MeshBuilder(wallFrame(room, wall), { seed: wall, rows: rowsOf(finishes[wall]) });
      builder.quad([-length / 2, 0, 0], [length, 0, 0], [0, top, 0], { step: WALL_STEP, holes });
      add(wall, wall, builder, { hideBehind: wall });
    });

    if (room.baseboard) {
      const stretches = gapsBetween(length, holes.filter((hole) => hole.v0 < BASEBOARD_HEIGHT));
      part(`${wall}-baseboard`, stretches, () => {
        const board = new MeshBuilder(wallFrame(room, wall));
        for (const [from, to] of stretches) baseboard(board, length, from, to);
        add(`${wall}-baseboard`, wall, board, { finish: "lacquer-white", hideBehind: wall });
      });
    }
  }

  const ceiling = (id: string, builder: MeshBuilder, options: Partial<SceneMesh> = {}) =>
    add(id, "ceiling", builder, { hideBehind: "ceiling", ...options });
  /** Horizontal rectangle facing down. */
  const downQuad = (x0: number, x1: number, z0: number, z1: number, y: number, step: number, holes?: Rect[]) =>
    new MeshBuilder().quad([x0, y, z0], [x1 - x0, 0, 0], [0, 0, z1 - z0], { step, holes });

  part("ceiling", null, () => {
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

      const edge = border - LIP_EDGE;
      ceiling("soffit", downQuad(-hw, hw, -hd, hd, h, CEILING_STEP, [{ u0: edge, u1: w - edge, v0: edge, v1: d - edge }]));
      ceiling("raised", downQuad(-rx, rx, -rz, rz, top, COVE_STEP), { cellSize: 0.14 });

      // Lip around the opening: visible from the room on its inner face, dark side toward the strip.
      const cove = new MeshBuilder(turned([0, h, 0], "x", 90));
      const [lx, lz] = [ix + LIP_THICKNESS, iz + LIP_THICKNESS];
      // It starts just behind the edge of the ceiling, then turns the corner in a small round.
      const lip: Profile = [
        [LIP_THICKNESS - LIP_EDGE - 0.001, -0.0002],
        [LIP_THICKNESS - LIP_EDGE, -0.0002],
        [LIP_THICKNESS - LIP_EDGE * 0.3, -LIP_EDGE * 0.45],
        [LIP_THICKNESS, -LIP_EDGE],
        [LIP_THICKNESS, -spec.lip],
        [0, -spec.lip],
        [0, 0],
      ];
      frameProfile(cove, { x0: -lx, x1: lx, y0: -lz, y1: lz }, lip, { step: 0.1, soft: 0.002 });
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
  });

  return { meshes, slots };
}

/** One board along a wall, mitred in the corners of the room and cut square at openings. */
function baseboard(builder: MeshBuilder, wall: number, from: number, to: number) {
  const mitre = ([, front]: ProfilePoint) => front;
  // Into the opening by a hair, so that the end is never level with what lines it.
  const past = () => -0.0004;
  const [first, last] = [from < 0.001, to > wall - 0.001];
  const lie: Lie = { start: [from - wall / 2, 0, 0], along: [1, 0, 0], inward: [0, 1, 0], front: [0, 0, 1], length: to - from };
  runProfile(builder, BASEBOARD, lie, { step: 0.12, soft: 0.0015, cut: [first ? mitre : past, last ? mitre : past] });
  const ends: Lie = { ...lie, start: [lie.start[0] - 0.0004, 0, 0], length: lie.length + 0.0008 };
  if (!first) capProfile(builder, BASEBOARD, ends, "start");
  if (!last) capProfile(builder, BASEBOARD, ends, "end");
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
