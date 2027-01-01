/** Turns a floor plan with its doors and windows into a home to light, and back for changing it. */
import { DEFAULT_OUTDOORS, DEFAULT_SITE } from "../daylight/daylight";
import { along, distance, dot2, inward, minus, toward } from "../plan/geometry";
import { isWet, useOf } from "../plan/roomKind";
import { placeRooms } from "../plan/rooms";
import type { FloorPlan, OpeningKind, PlanDraft, PlanOpening, Point } from "../plan/types";
import { getElementDefinition } from "../scene/elements";
import { beyond, shellOf, type Face } from "../scene/shell";
import { newId } from "./ids";
import type { Element, Room, StudioDocument } from "./types";
import { formatAbout, inches, type UnitSystem } from "./units";

/** Room to leave between the top of an opening and the ceiling, metres. */
const OVER = 0.03;
/** Panes no wider than this, metres. */
const PANE = 1.05;

type Ends = { a: Point; b: Point; d: Point; length: number };

function endsOf({ corners, walls }: FloorPlan, wallId: string): Ends | null {
  const wall = walls.find(({ id }) => id === wallId);
  const [a, b] = [wall?.from, wall?.to].map((id) => corners.find((corner) => corner.id === id));
  if (!a || !b) return null;
  const [p, q]: Point[] = [[a.x, a.z], [b.x, b.z]];
  return { a: p, b: q, d: toward(p, q), length: distance(p, q) };
}

/** Where on a face a place in its wall is: metres from its middle to the right. */
const across = (face: Face, p: Point) => dot2(minus(p, face.a), face.right) - face.length / 2;

/**
 * The side of a wall that an opening is seen from: doors on the side they open
 * to, windows inside. Null where the wall has no room on either side.
 */
function faceFor(room: Room, { a, d }: Ends, { wallId, at, width, opens }: PlanOpening): { face: Face; along: number } | null {
  const place = along(a, d, at);
  const right = inward(d);
  const faces = [...shellOf(room).faces.values()].filter(({ walls }) => walls.includes(wallId));
  const [best] = faces
    .map((face) => {
      const u = across(face, place);
      // How much of the opening is in this stretch, and whether it is on the wanted side.
      const shared = Math.min(face.length / 2, u + width / 2) - Math.max(-face.length / 2, u - width / 2);
      const facing = dot2(face.normal, right) > 0 ? "right" : "left";
      return { face, along: u, shared: shared + (facing === (opens ?? "right") ? width * 0.4 : 0), inside: shared > width * 0.3 };
    })
    .filter(({ inside }) => inside)
    .sort((one, two) => two.shared - one.shared);
  return best ?? null;
}

const held = (kind: string, key: string, value: number) => {
  const spec = getElementDefinition(kind)?.params.find((param) => param.key === key);
  return spec ? Math.min(spec.max, Math.max(spec.min, value)) : value;
};

const KINDS: Record<OpeningKind, string> = { door: "door", "double-door": "door", "sliding-door": "window", "garage-door": "garage-door", passage: "passage", window: "window" };
const LABELS: Record<OpeningKind, string> = { door: "Door", "double-door": "Double door", "sliding-door": "Sliding door", "garage-door": "Garage door", passage: "Open passage", window: "Window" };

/** The door or window of the studio for one in a plan. `before` keeps its looks when the plan is changed. */
function elementFor(room: Room, ends: Ends, opening: PlanOpening, before?: Element): Element | null {
  const found = faceFor(room, ends, opening);
  if (!found) return null;
  const { face } = found;
  const kind = KINDS[opening.kind];
  const width = Math.min(held(kind, "width", opening.width), face.length - 0.02);
  const sill = kind === "window" ? Math.max(0, opening.sill) : 0;
  const height = held(kind, "height", Math.min(opening.head, face.height - OVER) - sill);
  const limit = Math.max(0, (face.length - width) / 2);
  const place = Math.min(limit, Math.max(-limit, found.along)) + 0;
  const next = beyond(room, face, place - width / 2, place + width / 2);
  const params: Record<string, number> = { ...(before?.kind === kind ? before.params : {}), width, height };
  if (kind === "window") {
    params.columns ??= opening.kind === "sliding-door" ? Math.max(2, Math.ceil(width / 1.3)) : Math.max(1, Math.ceil(width / PANE - 0.25));
    // A sliding door has no casement in it.
    params.opens ??= opening.kind === "sliding-door" ? 0 : 1;
  }
  if (kind === "door") {
    // Its first corner is on the left when seen from the side on the right of the wall.
    const fromLeft = dot2(face.right, ends.d) > 0;
    params.hinges = (opening.hinge ?? "from") === (fromLeft ? "from" : "to") ? 0 : 1;
    params.leaves = opening.kind === "double-door" ? 2 : 1;
    // Between rooms it hangs on the side it opens to. One that leads outdoors can only hang inside.
    const side = dot2(face.normal, inward(ends.d)) > 0 ? "right" : "left";
    params.outward = !next && (opening.opens ?? side) !== side ? 1 : 0;
    // Standing open, rooms are seen through and lit through.
    params.open ??= next ? 86 : 0;
  }
  const { spaces } = shellOf(room);
  const names = [face, ...(next?.walls.map((wall) => wall.face) ?? [])].map(({ spaceId }) => spaces.find(({ id }) => id === spaceId)!.name);
  return {
    id: opening.id,
    kind,
    name: before && before.name !== before.id ? before.name : `${LABELS[opening.kind]}, ${[...new Set(names)].join(" to ")}`,
    wall: face.id,
    along: place,
    x: 0,
    z: 0,
    rotation: 0,
    elevation: sill,
    params,
    finishes: before?.kind === kind ? before.finishes : {},
  };
}

/** Doors and windows on the walls of a room, for a plan. `before` are the elements they may have been already. */
export function elementsFor(room: Room, openings: PlanOpening[], before: readonly Element[] = []): Element[] {
  return openings.flatMap((opening) => {
    const ends = room.plan && endsOf(room.plan, opening.wallId);
    return (ends && elementFor(room, ends, opening, before.find(({ id }) => id === opening.id))) ?? [];
  });
}

const OPENING_KINDS = new Set(Object.values(KINDS));
export const isOpening = ({ kind }: Pick<Element, "kind">) => OPENING_KINDS.has(kind);

/** The doors and windows of a floor as its plan has them. */
export function openingsOf({ room, elements }: Pick<StudioDocument, "room" | "elements">): PlanOpening[] {
  const { plan } = room;
  if (!plan) return [];
  const { faces } = shellOf(room);
  return elements.flatMap((element): PlanOpening[] => {
    const face = element.wall && isOpening(element) ? faces.get(element.wall) : undefined;
    if (!face) return [];
    const at = along(face.a, face.right, face.length / 2 + element.along);
    // Of the walls behind this stretch, the one that the middle of the opening is in.
    const lines = face.walls.flatMap((wallId) => {
      const ends = endsOf(plan, wallId);
      return ends ? [{ wallId, ends, share: dot2(minus(at, ends.a), ends.d) }] : [];
    });
    const [line] = lines.sort((one, two) => outside(one) - outside(two));
    if (!line) return [];
    const { width, height, hinges = 0, leaves = 0, outward = 0 } = element.params;
    const kind: OpeningKind =
      element.kind === "passage" || element.kind === "garage-door" ? element.kind : element.kind === "window" ? (element.elevation < 0.05 ? "sliding-door" : "window") : leaves === 2 || (leaves === 0 && width > 1.2) ? "double-door" : "door";
    const fromLeft = dot2(face.right, line.ends.d) > 0;
    const middle = element.along;
    const away = outward === 1 && !beyond(room, face, middle - width / 2, middle + width / 2);
    const door = element.kind === "door" ? { hinge: (hinges === 0) === fromLeft ? ("from" as const) : ("to" as const), opens: fromLeft !== away ? ("right" as const) : ("left" as const) } : {};
    return [{ id: element.id, wallId: line.wallId, kind, at: line.share, width, sill: element.elevation, head: element.elevation + height, ...door }];
  });
}

/** How far a place is past the ends of a wall. */
const outside = ({ share, ends }: { share: number; ends: Ends }) => Math.max(0, -share, share - ends.length);

/** Size of the box around x = z = 0 that all of a plan fits in. */
export function sizeOf(plan: FloorPlan): Pick<Room, "width" | "depth"> {
  const reach = (values: number[]) => Math.max(0.5, ...values.map(Math.abs)) * 2;
  return { width: reach(plan.corners.map(({ x }) => x)), depth: reach(plan.corners.map(({ z }) => z)) };
}

/** Longer homes and thicker walls than these, in metres, can't be opened again once they are saved. */
export const LONGEST = 200;
export const THICKEST = 3;

/** Why a plan is too large for a home, in words; null when it isn't. */
export function tooLarge({ corners, walls }: FloorPlan, units: UnitSystem): string | null {
  const reach = (values: number[]) => Math.max(0, ...values) - Math.min(...values);
  const long = corners.length === 0 ? 0 : Math.max(reach(corners.map(({ x }) => x)), reach(corners.map(({ z }) => z)));
  const thick = Math.max(0, ...walls.map(({ thickness }) => thickness));
  if (long > LONGEST) return `At this size the plan is ${formatAbout(long, units)} long, and a home can be ${formatAbout(LONGEST, units, true)} at most`;
  if (thick > THICKEST) return `At this size there is a wall ${formatAbout(thick, units)} thick, and ${formatAbout(THICKEST, units, true)} is the most`;
  return null;
}

/** Why a plan can't become a home, in words; null when it can. */
export function cantBuild({ plan }: PlanDraft, units: UnitSystem): string | null {
  if (plan.rooms.length === 0) return "Draw walls all the way around a room first";
  if (plan.rooms.every(({ shaft }) => shaft)) return "Every room is marked as a shaft or closed space. Turn that off for one of them first";
  return tooLarge(plan, units);
}

/** The plan with its middle at x = z = 0. */
function centred(plan: FloorPlan): FloorPlan {
  const middle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;
  const [dx, dz] = [middle(plan.corners.map(({ x }) => x)), middle(plan.corners.map(({ z }) => z))];
  const moved = <T extends { x: number; z: number }>(item: T): T => ({ ...item, x: item.x - dx, z: item.z - dz });
  return { ...plan, corners: plan.corners.map(moved), rooms: plan.rooms.map(moved), ...(plan.underlay ? { underlay: moved(plan.underlay) } : {}) };
}

/** Floors that suit what the rooms are for. */
export function floorsFor(plan: FloorPlan): Record<string, string> {
  return Object.fromEntries(
    plan.rooms.flatMap((room) => {
      const kind = useOf(room);
      const floor = isWet(kind) ? "limestone" : kind === "garage" ? "concrete-polished" : null;
      return floor ? [[`floor/${room.id}`, floor]] : [];
    }),
  );
}

/** A new home from a plan: its rooms, doors and windows, still without light. */
export function startFromPlan(draft: PlanDraft, { name, height }: { name: string; height: number }): StudioDocument {
  const plan = placeRooms(centred(draft.plan)).plan;
  const wall = "paint-warm-white";
  const room: Room = {
    ...sizeOf(plan),
    height,
    ceiling: { type: "flat" },
    finishes: { floor: "oak-wide-plank", ceiling: "paint-white", north: wall, east: wall, south: wall, west: wall, ...floorsFor(plan) },
    baseboard: true,
    plan,
  };
  const zone = { id: newId("z"), name: "Zone 1", control: "phase" as const };
  const scene = { id: newId("s"), name: "Full", zones: { [zone.id]: { level: 1, cctK: null, color: null } } };
  return {
    version: 1,
    id: newId("room"),
    name,
    room,
    elements: elementsFor(room, draft.openings),
    fixtures: [],
    runs: [],
    zones: [zone],
    scenes: [scene],
    activeSceneId: scene.id,
    site: DEFAULT_SITE,
    view: { outdoors: DEFAULT_OUTDOORS, exposure: 0, whiteBalanceK: null, units: "imperial", workPlane: inches(30) },
    ies: [],
    views: [],
  };
}
