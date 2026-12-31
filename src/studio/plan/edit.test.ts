import { describe, expect, it } from "vitest";
import { addOpening, addWall, canRemoveCorner, emptyDraft, freeStretches, joinPieces, moveCorner, moveOpening, moveWall, removeCorner, removeOpening, removeWall, resizeOpening, roomsOf, scalePlan, setLength, setOpening, setRoom, setWall, splitWall, turnPlan } from "./edit";
import { along, depthInside, distance, toward } from "./geometry";
import { outlineOf } from "./outline";
import { placeRooms, pointsOf, SMALLEST_ROOM } from "./rooms";
import { BAY, FLAT, HOUSES, VILLA } from "./testing/houses";
import { planOf, type Drawn } from "./testing/planOf";
import { wallEnds } from "./tidy";
import type { PlanDraft, PlanOpening, Point } from "./types";

const draftOf = (walls: Drawn[], openings: PlanOpening[] = []): PlanDraft => ({ plan: placeRooms(planOf(walls)).plan, openings });
const opening = (id: string, wallId: string, at: number, width = 0.8): PlanOpening => ({ id, wallId, kind: "door", at, width, sill: 0, head: 2.032, hinge: "from", opens: "right" });

/** Two rooms side by side, the wall between them ending on the sides of the long walls. */
const PAIR: Drawn[] = [[0, 0, 8, 0], [8, 0, 8, 4], [8, 4, 0, 4], [0, 4, 0, 0], [5, 0, 5, 4]];

const ends = (draft: PlanDraft, id: string) => wallEnds(draft, draft.plan.walls.find((wall) => wall.id === id)!)!;
const lengthOf = (draft: PlanDraft, id: string) => distance(...ends(draft, id));
/** Where an opening is in the building. */
const place = (draft: PlanDraft, id: string): Point => {
  const { wallId, at } = draft.openings.find((item) => item.id === id)!;
  const [a, b] = ends(draft, wallId);
  return along(a, toward(a, b), at).map((value) => Number(value.toFixed(3))) as Point;
};
const sizes = (draft: PlanDraft) => outlineOf(draft.plan).areas.map(({ size }) => Number(size.toFixed(2)));
const roomNames = (draft: PlanDraft) => draft.plan.rooms.map(({ name }) => name).sort();

describe("walls", () => {
  it("adds walls that make a room, and one that divides it", () => {
    let draft = emptyDraft();
    const around: Point[] = [[0, 0], [4, 0], [4, 3], [0, 3]];
    around.forEach((p, i) => (draft = addWall(draft, p, around[(i + 1) % 4], { thickness: 0.1 })));
    expect(draft.plan.corners).toHaveLength(4);
    expect(draft.plan.rooms.map(({ name }) => name)).toEqual(["Room 1"]);
    draft = addWall(draft, [2, 0], [2, 3], { open: true, id: "line" });
    expect(draft.plan.rooms).toHaveLength(2);
    expect(draft.plan.walls.find(({ id }) => id === "line")).toMatchObject({ open: true, thickness: 0 });
    // Too short, or there already.
    expect(addWall(draft, [1, 1], [1.02, 1])).toBe(draft);
    expect(addWall(draft, [0, 0], [4, 0])).toBe(draft);
  });

  it("moves a wall sideways with the walls that meet it staying straight", () => {
    const draft = draftOf(PAIR, [opening("top", "w0", 6), opening("side", "w1", 2), opening("between", "w4", 1.5)]);
    const next = moveWall(draft, "w0", -1);
    // It runs to the east, so minus is to the north; all three walls on it get longer.
    expect(ends(next, "w0")).toEqual([[0, -1], [8, -1]]);
    expect(ends(next, "w4")).toEqual([[5, -1], [5, 4]]);
    expect(lengthOf(next, "w1")).toBeCloseTo(5, 9);
    expect(place(next, "top")).toEqual([6, -1]);
    expect(place(next, "side")).toEqual([8, 2]);
    expect(place(next, "between")).toEqual([5, 1.5]);
    expect(next.plan.rooms).toHaveLength(2);
    expect(moveWall(next, "w0", 1)).toEqual(draft);
    expect(moveWall(draft, "w0", 0)).toBe(draft);
    expect(moveWall(draft, "nothing", 1)).toBe(draft);
  });

  it("slides along walls that aren't square to it", () => {
    const { plan, openings } = moveWall(BAY, "w2", 0.2);
    const [a, b] = ends({ plan, openings }, "w2");
    // The two slanted walls of the bay run at 45 degrees.
    expect([a, b]).toEqual([[expect.closeTo(6, 6), -1], [expect.closeTo(8.4, 6), -1]]);
  });

  it("makes a step where a wall goes on in the same line", () => {
    const draft = splitWall(draftOf([[0, 0, 8, 0], [8, 0, 8, 4], [8, 4, 0, 4], [0, 4, 0, 0]]), "w0", 5, "right");
    const next = moveWall(draft, "right", -1);
    expect(next.plan.walls).toHaveLength(6);
    expect(sizes(next)[0]).toBeCloseTo(7.9 * 3.9 + 2.9 * 1, 1);
    expect(next.plan.rooms).toHaveLength(1);
    // With another wall ending there, that one covers the step.
    const pieces = draftOf([[0, 0, 5, 0], [5, 0, 8, 0], [8, 0, 8, 4], [8, 4, 0, 4], [0, 4, 0, 0], [5, 0, 5, 4]]);
    const out = moveWall(pieces, "w1", -1);
    expect(out.plan.walls).toHaveLength(6);
    expect(ends(out, "w5")).toEqual([[5, -1], [5, 4]]);
    const inside = moveWall(pieces, "w1", 1);
    expect(inside.plan.walls).toHaveLength(6);
    expect(ends(inside, "w5")).toEqual([[5, 0], [5, 4]]);
    expect(ends(inside, "w1")).toEqual([[5, 1], [8, 1]]);
    for (const draft of [out, inside]) expect(draft.plan.rooms).toHaveLength(2);
  });

  it("moves a corner and keeps what ends on its walls there", () => {
    const draft = draftOf(PAIR, [opening("a", "w0", 2), opening("b", "w4", 1.5)]);
    const [, right] = ends(draft, "w0");
    const corner = draft.plan.walls[0].to;
    const next = moveCorner(draft, corner, [right[0], -2]);
    expect(ends(next, "w0")).toEqual([[0, 0], [8, -2]]);
    // The wall between the rooms still ends on it and still runs north.
    expect(ends(next, "w4")).toEqual([[5, -1.25], [5, 4]]);
    expect(place(next, "b")).toEqual([5, 1.5]);
    expect(place(next, "a")[0]).toBeCloseTo(2, 0);
    expect(next.plan.rooms).toHaveLength(2);
    expect(moveCorner(draft, corner, right)).toBe(draft);
    expect(moveCorner(draft, "nothing", [1, 1])).toBe(draft);
  });

  it("gives a wall an exact length and moves the wall at its end", () => {
    const draft = draftOf(PAIR, [opening("a", "w0", 1), opening("b", "w2", 7)]);
    const longer = setLength(draft, "w0", 9);
    expect(ends(longer, "w1")).toEqual([[9, 0], [9, 4]]);
    expect(place(longer, "b")).toEqual([1, 4]);
    const other = setLength(draft, "w0", 9, "to");
    expect(ends(other, "w3")).toEqual([[-1, 4], [-1, 0]]);
    expect(place(other, "a")).toEqual([1, 0]);
    // The wall between the rooms ends on the side of the long one, which moves with its other ends.
    const deeper = setLength(draft, "w4", 5);
    expect(ends(deeper, "w2")).toEqual([[8, 5], [0, 5]]);
    expect(lengthOf(deeper, "w1")).toBeCloseTo(5, 9);
    expect(setLength(draft, "w0", 8)).toBe(draft);
    expect(setLength(draft, "w0", 0)).toBe(draft);
    // At an angle the length is still exact.
    expect(lengthOf(setLength(BAY, "w1", 2), "w1")).toBeCloseTo(2, 4);
    // Nothing at its end: only that end moves.
    expect(ends(setLength(draftOf([[0, 0, 3, 0]]), "w0", 4), "w0")).toEqual([[0, 0], [4, 0]]);
  });

  it("moves both parts of a wall that another one ends at the middle of", () => {
    const pieces = draftOf([[0, 0, 5, 0], [5, 0, 8, 0], [8, 0, 8, 4], [8, 4, 0, 4], [0, 4, 0, 0], [5, 0, 5, 4]]);
    const next = setLength(pieces, "w5", 3, "to");
    expect(lengthOf(next, "w5")).toBeCloseTo(3, 9);
    expect(ends(next, "w0")).toEqual([[0, 1], [5, 1]]);
    expect(ends(next, "w1")).toEqual([[5, 1], [8, 1]]);
  });

  it("splits a wall beside its openings and leaves them where they are", () => {
    const draft = draftOf(PAIR, [opening("a", "w0", 2), opening("b", "w0", 6)]);
    const next = splitWall(draft, "w0", 2.1, "second");
    expect(lengthOf(next, "w0")).toBeCloseTo(2.45, 9);
    expect(next.openings.map(({ id, wallId }) => [id, wallId])).toEqual([["a", "w0"], ["b", "second"]]);
    expect([place(next, "a"), place(next, "b")]).toEqual([place(draft, "a"), place(draft, "b")]);
    expect(sizes(next)).toEqual(sizes(draft));
    expect(joinPieces(next)).toEqual(draft);
    // No room for a cut.
    const full = draftOf([[0, 0, 1, 0]], [opening("a", "w0", 0.5, 0.96)]);
    expect(splitWall(full, "w0", 0.5)).toBe(full);
  });

  it("removes a wall with its openings, and joins the rooms", () => {
    const draft = draftOf(PAIR, [opening("a", "w0", 2), opening("b", "w4", 2)]);
    const next = removeWall(draft, "w4");
    expect(next.openings.map(({ id }) => id)).toEqual(["a"]);
    expect(next.plan.rooms).toHaveLength(1);
    expect(next.plan.corners).toHaveLength(4);
    expect(removeWall(draft, "nothing")).toBe(draft);
  });

  it("sets the thickness, and makes a wall a dividing line and back", () => {
    const draft = draftOf(PAIR, [opening("b", "w4", 2)]);
    const thick = setWall(draft, "w4", { thickness: 0.3 });
    expect(sizes(thick).reduce((sum, size) => sum + size)).toBeCloseTo((7.9 - 0.3) * 3.9, 1);
    expect(setWall(draft, "w4", { thickness: 40 }).plan.walls[4].thickness).toBe(1);
    const open = setWall(draft, "w4", { open: true });
    expect(open.openings).toEqual([]);
    expect(open.plan.rooms).toHaveLength(2);
    expect(setWall(open, "w4", { open: false }).plan).toEqual(draft.plan);
    expect(setWall(draft, "w4", { thickness: 0.1 })).toBe(draft);
  });

  it("takes a corner out", () => {
    const draft = draftOf([[0, 0, 3, 0], [3, 0, 8, 0.5], [8, 0.5, 8, 4], [8, 4, 0, 4], [0, 4, 0, 0]], [opening("a", "w0", 1.5)]);
    const corner = draft.plan.walls[0].to;
    expect(canRemoveCorner(draft.plan, corner)).toBe(true);
    const next = removeCorner(draft, corner);
    expect(next.plan.walls).toHaveLength(4);
    expect(next.openings).toHaveLength(1);
    expect(next.openings[0].wallId).toBe("w1");
    expect(place(next, "a")[0]).toBeCloseTo(1.5, 1);
  });

  it("joins the pieces of a wall and turns their doors the right way", () => {
    // The second piece runs the other way.
    const draft = draftOf([[0, 0, 5, 0], [9, 0, 5, 0], [9, 0, 9, 4], [9, 4, 0, 4], [0, 4, 0, 0], [5, 0, 5, 4]], [opening("a", "w1", 1)]);
    const next = joinPieces(draft);
    expect(next.plan.walls.map(({ id }) => id)).toEqual(["w0", "w2", "w3", "w4", "w5"]);
    expect(next.openings[0]).toMatchObject({ wallId: "w0", hinge: "to", opens: "left" });
    expect(place(next, "a")).toEqual([8, 0]);
    expect(sizes(next)).toEqual(sizes(draft));
    expect(next.plan.rooms).toEqual(draft.plan.rooms);
    for (const house of Object.values(HOUSES)) expect(joinPieces(house)).toBe(house);
  });
});

describe("doors and windows", () => {
  const draft = draftOf(PAIR, [opening("a", "w0", 1), opening("b", "w0", 3)]);

  it("tells where a wall is free", () => {
    expect(freeStretches(draft, "w0")).toEqual([[0.02, 0.6], [1.4, 2.6], [3.4, 7.98]]);
    expect(freeStretches(draft, "w0", "a")).toEqual([[0.02, 2.6], [3.4, 7.98]]);
    expect(freeStretches(setWall(draft, "w0", { open: true }), "w0")).toEqual([]);
  });

  it("adds one where there is room", () => {
    const next = addOpening(draft, "w0", "window", 5, { id: "new" });
    expect(next.openings[2]).toEqual({ id: "new", wallId: "w0", kind: "window", at: 5, width: 1.219, sill: 0.61, head: 2.134 });
    // Beside the door it was put over, and narrower where the wall ends.
    expect(addOpening(draft, "w0", "door", 3.2, { id: "new" }).openings[2]).toMatchObject({ at: expect.closeTo(3.4 + 0.813 / 2, 9), hinge: "from", opens: "right" });
    expect(addOpening(draft, "w0", "door", 0.1, { id: "new" }).openings[2]).toMatchObject({ width: 0.58, at: 0.31 });
    expect(addOpening(draft, "nothing", "door", 1)).toBe(draft);
  });

  it("moves one along its wall, past others and into another wall", () => {
    expect(moveOpening(draft, "a", 1.9).openings[0].at).toBeCloseTo(1.9, 9);
    expect(moveOpening(draft, "a", 2.4).openings[0].at).toBeCloseTo(2.2, 9);
    expect(moveOpening(draft, "a", 3.6).openings[0].at).toBeCloseTo(3.8, 9);
    expect(moveOpening(draft, "a", 99).openings[0].at).toBeCloseTo(7.58, 9);
    expect(moveOpening(draft, "a", 1, "w4").openings[0]).toMatchObject({ wallId: "w4", at: 1 });
    expect(moveOpening(draft, "a", 1)).toBe(draft);
  });

  it("changes the width on one side only", () => {
    const wider = resizeOpening(draft, "b", "to", 4).openings[1];
    expect([wider.at - wider.width / 2, wider.at + wider.width / 2]).toEqual([expect.closeTo(2.6, 9), 4]);
    const stopped = resizeOpening(draft, "b", "from", 0).openings[1];
    expect(stopped.at - stopped.width / 2).toBeCloseTo(1.4, 9);
    expect(resizeOpening(draft, "b", "to", 0).openings[1].width).toBeCloseTo(0.2, 9);
  });

  it("changes the kind and the size", () => {
    const window = setOpening(draft, "a", { kind: "window" }).openings[0];
    expect(window).toEqual({ id: "a", wallId: "w0", kind: "window", at: 1, width: 0.8, sill: 0.61, head: 2.134 });
    expect(setOpening(draft, "a", { width: 9 }).openings[0].width).toBeCloseTo(2.58, 9);
    expect(setOpening(draft, "a", { head: 0 }).openings[0].head).toBeCloseTo(0.1, 9);
    expect(setOpening(draft, "a", { hinge: "to", opens: "left" }).openings[0]).toMatchObject({ hinge: "to", opens: "left" });
    expect(setOpening(draft, "a", { hinge: "from" })).toBe(draft);
  });

  it("removes one", () => {
    expect(removeOpening(draft, "a").openings.map(({ id }) => id)).toEqual(["b"]);
    expect(removeOpening(draft, "nothing")).toBe(draft);
  });

  it("puts openings next to each other when their wall gets too short for them", () => {
    const short = setLength(draftOf([[0, 0, 5, 0]], [opening("a", "w0", 1), opening("b", "w0", 4)]), "w0", 2);
    expect(short.openings.map(({ at }) => at)).toEqual([expect.closeTo(0.78, 6), expect.closeTo(1.58, 6)]);
    // Both don't fit any more.
    expect(setLength(short, "w0", 1.2).openings).toHaveLength(1);
  });
});

describe("rooms and the whole plan", () => {
  it("names a room and sets its height", () => {
    const [first] = FLAT.plan.rooms;
    const next = setRoom(FLAT, first.id, { name: " Lounge ", height: 3, shaft: true });
    expect(next.plan.rooms[0]).toEqual({ ...first, name: "Lounge", height: 3, shaft: true });
    expect(setRoom(next, first.id, { name: first.name, height: null, shaft: false })).toEqual(FLAT);
    expect(setRoom(FLAT, first.id, { name: "  " })).toBe(FLAT);
  });

  it("turns the plan with its drawing", () => {
    const underlay = { name: "x.pdf", image: "data:", x: 3, z: 1, width: 12, depth: 9, turn: 170 };
    const draft = { ...VILLA, plan: { ...VILLA.plan, underlay } };
    const next = turnPlan(draft, 90);
    expect(next.plan.underlay).toMatchObject({ turn: -100 });
    expect(sizes(next)).toEqual(sizes(draft));
    expect(roomNames(next)).toEqual(roomNames(draft));
    const back = turnPlan(next, -90);
    expect(back.plan.corners).toEqual(draft.plan.corners);
    expect(back.plan.underlay).toEqual(underlay);
    expect(turnPlan(draft, 360)).toBe(draft);
    expect(roomNames(turnPlan(draft, 13))).toEqual(roomNames(draft));
  });

  it("changes the size of everything but the heights", () => {
    const next = scalePlan(FLAT, 2);
    expect(sizes(next)[0]).toBeCloseTo(sizes(FLAT)[0] * 4, 1);
    expect(next.openings[0]).toMatchObject({ width: 1.9, head: 2.032 });
    expect(roomNames(next)).toEqual(roomNames(FLAT));
    expect(lengthOf(scalePlan(next, 0.5), "w0")).toBeCloseTo(10.8, 9);
    for (const factor of [1, 0, -2, NaN, Infinity]) expect(scalePlan(FLAT, factor)).toBe(FLAT);
  });
});

/** The same numbers each time. */
function chance(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("a thousand changes in a row", () => {
  it("keeps numbers, openings and rooms in order", () => {
    const next = chance(7);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
    const range = (from: number, to: number) => from + next() * (to - from);
    let draft: PlanDraft = FLAT;
    const spot = (): Point => (next() < 0.5 && draft.plan.corners.length > 0 ? (({ x, z }) => [x, z] as Point)(pick(draft.plan.corners)) : [range(0, 11), range(0, 8.4)]);
    const wall = () => pick(draft.plan.walls)?.id ?? "";
    const door = () => pick(draft.openings)?.id ?? "";
    const changes: Array<() => PlanDraft> = [
      () => addWall(draft, spot(), spot(), { thickness: range(0.05, 0.4), open: next() < 0.2 }),
      () => addWall(draft, spot(), spot(), { thickness: range(0.05, 0.4) }),
      () => removeWall(draft, wall()),
      () => moveWall(draft, wall(), range(-1, 1)),
      () => moveWall(draft, wall(), range(-0.2, 0.2)),
      () => moveCorner(draft, pick(draft.plan.corners)?.id ?? "", next() < 0.5 ? spot() : [range(0, 11), range(0, 8.4)]),
      () => setLength(draft, wall(), range(0.1, 8), pick(["from", "to"])),
      () => splitWall(draft, wall(), range(0, 8)),
      () => setWall(draft, wall(), { thickness: range(0.02, 0.5) }),
      () => setWall(draft, wall(), { open: next() < 0.3 }),
      () => removeCorner(draft, pick(draft.plan.corners)?.id ?? ""),
      () => joinPieces(draft),
      () => addOpening(draft, wall(), pick(["door", "double-door", "sliding-door", "passage", "window"]), range(0, 8)),
      () => addOpening(draft, wall(), "door", range(0, 8)),
      () => moveOpening(draft, door(), range(-1, 9), next() < 0.3 ? wall() : undefined),
      () => resizeOpening(draft, door(), pick(["from", "to"]), range(-1, 9)),
      () => setOpening(draft, door(), { kind: pick(["door", "window", "passage"]), width: range(0, 4), sill: range(0, 1), head: range(0, 3) }),
      () => removeOpening(draft, door()),
      () => setRoom(draft, pick(draft.plan.rooms)?.id ?? "", { name: `Den ${Math.floor(next() * 9)}`, height: next() < 0.3 ? null : range(2, 4), shaft: next() < 0.1 }),
      () => turnPlan(draft, pick([90, 180, 270, 12.5, -12.5])),
      () => scalePlan(draft, pick([1.05, 1 / 1.05])),
    ];
    let done = 0;
    for (let i = 0; i < 1000; i += 1) {
      const change = Math.floor(next() * changes.length);
      const was = draft;
      draft = changes[change]();
      // Many walls take long, and with none left nothing happens.
      if (draft.plan.walls.length > 20 || draft.plan.walls.length < 4) draft = was;
      if (draft !== was) done += 1;
      const note = `change ${i}, kind ${change}`;
      const numbers = JSON.stringify(draft, (_, value: unknown) => (typeof value === "number" && !Number.isFinite(value) ? "broken" : value));
      expect(numbers.includes("broken"), note).toBe(false);
      const taken = new Map<string, Array<[number, number]>>();
      for (const { id, wallId, at, width, sill, head } of draft.openings) {
        const host = draft.plan.walls.find((item) => item.id === wallId);
        expect(host && !host.open, `${note}: ${id} has a wall`).toBe(true);
        const [from, to] = [at - width / 2, at + width / 2];
        expect(from, note).toBeGreaterThan(0);
        expect(to, note).toBeLessThan(lengthOf(draft, wallId));
        expect(head, note).toBeGreaterThan(sill);
        for (const [start, stop] of taken.get(wallId) ?? []) expect(Math.min(to, stop) - Math.max(from, start), `${note}: openings over each other`).toBeLessThan(1e-4);
        taken.set(wallId, [...(taken.get(wallId) ?? []), [from, to]]);
      }
      const { rooms, outline } = roomsOf(draft.plan);
      expect(rooms.map(({ room }) => room), note).toEqual(draft.plan.rooms);
      expect(rooms, note).toHaveLength(outline.areas.filter(({ size }) => size >= SMALLEST_ROOM).length);
      for (const { room, area } of rooms) expect(depthInside(pointsOf(area.sides), area.holes.map(pointsOf), [room.x, room.z]), `${note}: ${room.name} is in its walls`).toBeGreaterThan(0);
      if (i % 20 === 0) expect(placeRooms(draft.plan).plan, `${note}: rooms are settled`).toBe(draft.plan);
      const used = new Set(draft.plan.walls.flatMap(({ from, to }) => [from, to]));
      expect(draft.plan.corners.every(({ id }) => used.has(id)), `${note}: no corner is left over`).toBe(true);
    }
    expect(done).toBeGreaterThan(600);
  }, 120_000);
});
