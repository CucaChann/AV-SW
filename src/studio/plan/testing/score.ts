/** Compares a plan that was found in a drawing with the real one. */
import { along, depthInside, distance, distanceToSegment, dot2, inward, toward } from "../geometry";
import { placeRooms, pointsOf } from "../rooms";
import type { FloorPlan, PlanDraft, PlanOpening, Point } from "../types";

export type Score = {
  /** Share of the real walls that were found, and share of the found walls that are real; by length. */
  walls: { found: number; right: number };
  /** Rooms around the same place and with the same size within a tenth, against all real rooms and all found rooms. */
  rooms: { found: number; right: number };
  /** Openings of the right sort within a hand's width of their place. */
  openings: { found: number; right: number };
  /** Share of the doors found that turn at the right end and to the right side. */
  swings: number;
  /** What was missed or made up, in words. */
  missed: string[];
  extra: string[];
};

const STEP = 0.05;
type Line = { a: Point; b: Point; name: string };

const linesOf = ({ corners, walls }: FloorPlan): Line[] => {
  const places = new Map(corners.map(({ id, x, z }) => [id, [x, z] as Point]));
  return walls.filter(({ open }) => !open).map(({ from, to }) => {
    const [a, b] = [places.get(from)!, places.get(to)!];
    return { a, b, name: `wall ${[...a, ...b].map((value) => value.toFixed(2)).join(" ")}` };
  });
};

/** How much of one set of lines runs along another, within `near` metres and about the same direction. */
function covered(lines: Line[], others: Line[], near: number) {
  let total = 0;
  let good = 0;
  const bad: string[] = [];
  for (const { a, b, name } of lines) {
    const d = toward(a, b);
    const steps = Math.max(1, Math.round(distance(a, b) / STEP));
    let hits = 0;
    for (let i = 0; i < steps; i += 1) {
      const p = along(a, d, ((i + 0.5) / steps) * distance(a, b));
      if (others.some((other) => Math.abs(dot2(d, toward(other.a, other.b))) > 0.99 && distanceToSegment(other.a, other.b, p) < near)) hits += 1;
    }
    total += distance(a, b);
    good += (hits / steps) * distance(a, b);
    if (hits / steps < 0.9) bad.push(`${name} (${Math.round((hits / steps) * 100)} %)`);
  }
  return { share: total > 0 ? good / total : 1, bad };
}

const placeOf = ({ plan }: PlanDraft, { wallId, at }: PlanOpening): Point => {
  const wall = plan.walls.find(({ id }) => id === wallId)!;
  const [a, b] = [wall.from, wall.to].map((id) => plan.corners.find((corner) => corner.id === id)!).map(({ x, z }) => [x, z] as Point);
  return along(a, toward(a, b), at);
};

/** Where a door has its hinges, and the way it opens. */
const swingOf = ({ plan }: PlanDraft, { wallId, at, width, hinge, opens }: PlanOpening): { hinge: Point; opens: Point } => {
  const wall = plan.walls.find(({ id }) => id === wallId)!;
  const [a, b] = [wall.from, wall.to].map((id) => plan.corners.find((corner) => corner.id === id)!).map(({ x, z }) => [x, z] as Point);
  const d = toward(a, b);
  const right = inward(d);
  return { hinge: along(a, d, at + (hinge === "to" ? width / 2 : -width / 2)), opens: opens === "left" ? [-right[0], -right[1]] : right };
};

/** The door of a garage is hardly ever drawn: without a word about it nobody can tell it from a passage. */
const sort = (kind: PlanOpening["kind"]) => (kind === "window" || kind === "sliding-door" ? "glass" : kind === "passage" || kind === "garage-door" ? "passage" : "door");

/** `found` and `real` in the same place: move what was found back with `Found.origin` first. */
export function scorePlan(found: PlanDraft, real: PlanDraft, near = 0.08): Score {
  const share = (part: number, whole: number) => (whole > 0 ? part / whole : 1);
  const missed: string[] = [];
  const extra: string[] = [];
  const forward = covered(linesOf(real.plan), linesOf(found.plan), near);
  const back = covered(linesOf(found.plan), linesOf(real.plan), near);
  missed.push(...forward.bad);
  extra.push(...back.bad);

  // No drawing shows the lines that only tell two parts of one room apart.
  const [one, two] = [real, found].map(({ plan }) => placeRooms({ ...plan, walls: plan.walls.filter(({ open }) => !open) }).rooms);
  const same = one.filter(({ room, area }) => {
    const twin = two.find((other) => depthInside(pointsOf(other.area.sides), other.area.holes.map(pointsOf), [room.x, room.z]) > 0 && Math.abs(other.area.size / area.size - 1) < 0.1);
    if (!twin) missed.push(`room ${room.name} (${area.size.toFixed(1)} m²)`);
    return twin;
  }).length;

  const hung = (draft: PlanDraft) => draft.openings.filter(({ kind }) => kind === "door" || kind === "double-door").map((opening) => ({ opening, at: placeOf(draft, opening), ...swingOf(draft, opening) }));
  const doors = hung(found).flatMap((door) => {
    const twin = hung(real).find(({ at, opening }) => opening.kind === door.opening.kind && distance(at, door.at) < 0.15);
    return twin ? [{ door, twin }] : [];
  });
  const turned = doors.filter(({ door, twin }) => (door.opening.kind === "double-door" || distance(door.hinge, twin.hinge) < 0.3) && dot2(door.opens, twin.opens) > 0.9);
  if (turned.length < doors.length) extra.push(`${doors.length - turned.length} doors turn the wrong way`);

  const spots = (draft: PlanDraft) => draft.openings.map((opening) => ({ opening, at: placeOf(draft, opening) }));
  const match = (from: ReturnType<typeof spots>, to: ReturnType<typeof spots>, out: string[]) =>
    from.filter(({ opening, at }) => {
      const twin = to.some((other) => sort(other.opening.kind) === sort(opening.kind) && distance(at, other.at) < 0.15 && Math.abs(other.opening.width - opening.width) < 0.2);
      if (!twin) out.push(`${opening.kind} ${opening.width.toFixed(2)} at ${at.map((value) => value.toFixed(2)).join(" ")}`);
      return twin;
    }).length;
  return {
    walls: { found: forward.share, right: back.share },
    rooms: { found: share(same, one.length), right: share(same, two.length) },
    openings: { found: share(match(spots(real), spots(found), missed), real.openings.length), right: share(match(spots(found), spots(real), extra), found.openings.length) },
    swings: share(turned.length, doors.length),
    missed,
    extra,
  };
}

/** Puts a found plan back where its drawing had it. */
export function movePlan(draft: PlanDraft, to: (p: Point) => Point): PlanDraft {
  const corners = draft.plan.corners.map((corner) => {
    const [x, z] = to([corner.x, corner.z]);
    return { ...corner, x, z };
  });
  const rooms = draft.plan.rooms.map((room) => {
    const [x, z] = to([room.x, room.z]);
    return { ...room, x, z };
  });
  return { ...draft, plan: { ...draft.plan, corners, rooms } };
}

