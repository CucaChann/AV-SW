import { describe, expect, it } from "vitest";
import { removeOpening, removeWall, roomsOf } from "../../plan/edit";
import type { Point, PlanDraft, PlanOpening } from "../../plan/types";
import { drawPlan, PLAIN, sheetOf } from "../../plan/testing/draw";
import { FLAT, VILLA } from "../../plan/testing/houses";
import { planOf } from "../../plan/testing/planOf";
import { aroundRoom } from "./aroundRoom";
import { checksOf, isChecked, looseEnds } from "./checks";
import { begin, record, redo, rest, undo } from "./history";
import { nearestWall, pickAt } from "./pick";
import { buildingOn, doorIn, doorOf, onLines, type Door } from "./size";
import { betweenLines, jambsAt, LineIndex, snap, snapAcross, thicknessAlong, type Segment } from "./snap";
import { symbolOf } from "./symbols";
import { fitView, fromScreen, onScreen, pinched, zoomAt } from "./view";

const zoom = { least: 1, most: 1000 };
const near = (value: number) => expect.closeTo(value, 6) as number;

describe("the view", () => {
  const view = { scale: 50, x: 100, y: 40 };

  it("goes to the screen and back", () => {
    expect(onScreen(view, [2, 3])).toEqual([200, 190]);
    expect(fromScreen(view, [200, 190])).toEqual([2, 3]);
  });

  it("zooms around the pointer and stops at the limits", () => {
    const next = zoomAt(view, [200, 190], 2, zoom);
    expect(next.scale).toBe(100);
    expect(onScreen(next, [2, 3])).toEqual([200, 190]);
    expect(zoomAt(view, [0, 0], 1e6, zoom).scale).toBe(1000);
    expect(zoomAt(view, [0, 0], 1e-6, zoom).scale).toBe(1);
  });

  it("follows two fingers", () => {
    const next = pinched(view, [[100, 100], [200, 100]], [[150, 200], [350, 200]], zoom);
    expect(next.scale).toBe(100);
    expect(onScreen(next, fromScreen(view, [150, 100]))).toEqual([near(250), near(200)]);
  });

  it("shows everything in the middle", () => {
    const next = fitView({ left: 0, right: 10, top: 0, bottom: 5 }, { width: 600, height: 600 }, 50, zoom);
    expect(next).toEqual({ scale: 50, x: 50, y: 175 });
    // A single point doesn't zoom in without end.
    expect(fitView({ left: 1, right: 1, top: 1, bottom: 1 }, { width: 600, height: 600 }, 50, zoom).scale).toBe(1000);
  });
});

describe("undo", () => {
  it("goes back and forth", () => {
    let steps = begin("a");
    steps = record(record(steps, "b"), "c");
    expect(record(steps, "c")).toBe(steps);
    expect(undo(steps).now).toBe("b");
    expect(redo(undo(steps)).now).toBe("c");
    expect(undo(undo(undo(steps))).now).toBe("a");
    expect(redo(record(undo(steps), "d")).now).toBe("d");
  });

  it("takes a held key as one step", () => {
    let steps = begin(0);
    for (let i = 1; i < 5; i += 1) steps = record(steps, i, "corner 1");
    expect(undo(steps).now).toBe(0);
    expect(undo(record(rest(steps), 9, "corner 1")).now).toBe(4);
  });
});

/** A wall 20 cm thick from 0, 0 to 6, 0 as a drawing shows it, with a door from 2 to 2.9. */
const DRAWN: Segment[] = [
  [[0, -0.1], [2, -0.1]], [[2.9, -0.1], [6, -0.1]], [[0, 0.1], [2, 0.1]], [[2.9, 0.1], [6, 0.1]],
  [[2, -0.1], [2, 0.1]], [[2.9, -0.1], [2.9, 0.1]], [[2.9, 0.1], [2.9, 1]],
];

describe("exact places", () => {
  const corners: Point[] = [[0, 0], [6, 0], [6, 4]];
  const walls: Segment[] = [[[0, 0], [6, 0]], [[6, 0], [6, 4]]];
  const to = { corners, walls, reach: 0.2 };

  it("takes corners first, then walls", () => {
    expect(snap([5.9, 0.1], to)).toMatchObject({ at: [6, 0], on: "corner" });
    expect(snap([3, 0.15], to)).toEqual({ at: [3, 0], on: "wall", guides: [] });
    expect(snap([3, 2], to)).toEqual({ at: [3, 2], on: "free", guides: [] });
  });

  it("keeps walls square and lengths whole", () => {
    expect(snap([3.02, 2.51], { ...to, from: [[3, 0]], step: 0.1 })).toMatchObject({ at: [3, 2.5], on: "square" });
    // Square to where it starts, and right on the wall it reaches.
    expect(snap([5.9, 2.1], { ...to, from: [[1, 2]] })).toMatchObject({ at: [6, 2], on: "wall" });
    // At 45 degrees.
    const { at } = snap([2.05, 1.95], { corners: [], walls: [], reach: 0.2, from: [[0, 0]] });
    expect(at[0]).toBeCloseTo(at[1], 9);
  });

  it("lines up with other corners and shows why", () => {
    const { at, guides } = snap([2, 3.9], to);
    expect(at).toEqual([2, 4]);
    expect(guides).toEqual([[[6, 4], [2, 4]]]);
  });

  it("finds walls, their thickness and doors in the drawing", () => {
    const lines = new LineIndex(DRAWN);
    expect(betweenLines([1, 0.03], lines)).toMatchObject({ p: [1, near(0)], thickness: near(0.2) });
    expect(betweenLines([1, 0.9], lines)).toBeNull();
    expect(snap([1, 0.03], { corners: [], walls: [], lines, reach: 0.05 }).at).toEqual([near(1), near(0)]);
    expect(thicknessAlong(lines, [0, 0], [6, 0])).toBeCloseTo(0.2, 9);
    expect(thicknessAlong(lines, [0, 1], [6, 1])).toBeNull();
    expect(jambsAt(lines, [[0, 0], [6, 0]], 2.3, 0.2)).toEqual({ at: near(2.45), width: near(0.9) });
    expect(jambsAt(lines, [[0, 0], [6, 0]], 4.5, 0.2)).toBeNull();
  });

  it("looks only at lines nearby", () => {
    const many: Segment[] = Array.from({ length: 20000 }, (_, i) => [[(i % 200) * 0.5, Math.floor(i / 200)], [(i % 200) * 0.5 + 0.4, Math.floor(i / 200)]]);
    const lines = new LineIndex([...many, [[-5, 50.2], [105, 50.3]]]);
    expect(lines.near([20.2, 50.05], 0.1)).toEqual([[[20, 50], [20.4, 50]]]);
    expect(lines.near([20.2, 50.23], 0.1)).toHaveLength(1);
  });

  it("stops a wall where it is in line with something", () => {
    expect(snapAcross(0.52, [0, 0.5, 1], 0.05)).toBe(0.5);
    expect(snapAcross(0.7, [0, 0.5, 1], 0.05)).toBe(0.7);
  });
});

describe("what is under the pointer", () => {
  const { rooms } = roomsOf(FLAT.plan);
  const at = (p: Point) => pickAt(FLAT, rooms, p, 0.1);
  const nameOf = (picked: ReturnType<typeof at>) => FLAT.plan.rooms.find(({ id }) => id === picked?.id)?.name;

  it("prefers the smaller thing", () => {
    expect(at([10.75, 0.05])?.kind).toBe("corner");
    expect(FLAT.openings.find(({ id }) => id === at([2, 0.05])?.id)?.kind).toBe("window");
    expect(at([6.05, 2])?.kind).toBe("wall");
    expect(nameOf(at([8.4, 2]))).toBe("Bedroom 1");
    expect(at([-3, 2])).toBeNull();
  });

  it("still finds rooms, walls and doors when a finger covers half a room", () => {
    const coarse = (p: Point) => pickAt(VILLA, roomsOf(VILLA.plan).rooms, p, 1.3);
    expect(coarse([10.5, 3.4])?.kind).toBe("room");
    expect(coarse([8.2, 1.9])?.kind).toBe("opening");
    expect(coarse([8.3, 6.2])).toEqual({ kind: "wall", id: "w6" });
    expect(coarse([9.6, 8.7])?.kind).toBe("opening");
    expect(coarse([18.8, 0.3])?.kind).toBe("corner");
  });

  it("measures to the face of a wall", () => {
    expect(nearestWall(FLAT, [3, 0.15], 0.1)?.wall.id).toBe("w0");
    expect(nearestWall(FLAT, [3, 0.3], 0.1)).toBeNull();
    // The line between living room and kitchen is no place for a door.
    expect(nearestWall(FLAT, [1.5, 3.9], 0.1)?.wall.open).toBe(true);
    expect(nearestWall(FLAT, [1.5, 3.9], 0.1, false)).toBeNull();
  });
});

describe("what is around a room", () => {
  const { rooms } = roomsOf(FLAT.plan);
  const around = (name: string) => aroundRoom(FLAT, rooms, rooms.find(({ room }) => room.name === name)!).map(({ text }) => text);

  it("lists walls with their doors and windows, and where they lead", () => {
    expect(around("Bath").sort()).toEqual(["Bottom wall", "Door to Hall", "Left wall", "Right wall", "Top wall", "Window"]);
    expect(around("Kitchen").sort()).toEqual(["Bottom wall", "Left wall", "Open passage to Hall", "Right wall", "Top dividing line", "Window"]);
    expect(around("Hall")).toContain("Door to outside");
  });

  it("gives the clear length and what to pick", () => {
    const pieces = aroundRoom(FLAT, rooms, rooms.find(({ room }) => room.name === "Bedroom 1")!);
    const top = pieces.find(({ text }) => text === "Top wall")!;
    expect(top.picked).toEqual({ kind: "wall", id: "w0" });
    // From the inside wall at 6 to the outside wall at 10.8.
    expect(top.length).toBeGreaterThan(4.5);
    expect(top.length).toBeLessThan(4.8);
    expect(pieces.find(({ text }) => text === "Window")!.length).toBe(2);
  });
});

describe("symbols", () => {
  const door: PlanOpening = { id: "o", wallId: "w", kind: "door", at: 2, width: 1, sill: 0, head: 2, hinge: "from", opens: "right" };
  const wall: [Point, Point] = [[0, 0], [4, 0]];

  it("swings doors from their hinges to the side they open to", () => {
    // The wall runs to the east, so its right is the south.
    expect(symbolOf(door, wall, 0.2)).toMatchObject({ gap: [[1.5, -0.1], [2.5, -0.1], [2.5, 0.1], [1.5, 0.1]], swing: "M1.5000 0.1000L1.5000 1.1000A1.0000 1.0000 0 0 0 2.5000 0.1000Z" });
    expect(symbolOf({ ...door, hinge: "to", opens: "left" }, wall, 0.2).swing).toBe("M2.5000 -0.1000L2.5000 -1.1000A1.0000 1.0000 0 0 0 1.5000 -0.1000Z");
    expect(symbolOf({ ...door, kind: "double-door" }, wall, 0.2).swing.match(/M/g)).toHaveLength(2);
    for (const kind of ["window", "passage", "sliding-door"] as const) expect(symbolOf({ ...door, kind }, wall, 0.2).swing).toBe("");
  });
});

describe("things to check", () => {
  const checks = (draft: PlanDraft) => checksOf(draft, roomsOf(draft.plan).rooms).map(({ text }) => text);

  it("has nothing to say about a good plan", () => {
    expect(checks(FLAT)).toEqual([]);
    // A fireplace that stands free is meant that way.
    expect(checks(VILLA)).toEqual([]);
  });

  it("doesn't repeat what was noted when the drawing was read", () => {
    expect(["A wall ends in the open.", "3 walls end in the open near Hall", "No closed rooms were found. Check that the walls meet."].every(isChecked)).toBe(true);
    expect(isChecked("The walls are drawn as single lines, so their thickness is a guess.")).toBe(false);
  });

  it("finds rooms without a door and walls that end in the open", () => {
    const bath = FLAT.openings.find(({ at, kind, width }) => kind === "door" && width === 0.75 && at > 0)!;
    expect(checks(removeOpening(FLAT, bath.id))).toEqual(["Bath has no door"]);
    const open = removeWall(FLAT, "w8");
    expect(looseEnds(open)).toHaveLength(2);
    // Hall, bath and bedroom have become one, called after the hall.
    expect(checks(open).filter((text) => /open near/.test(text))).toEqual(["2 walls end in the open near Hall"]);
    expect(checks({ plan: planOf([[0, 0, 3, 0]]), openings: [] })).toEqual(["2 walls end in the open", "The walls don't close around a room yet"]);
    expect(checks({ plan: planOf([]), openings: [] })).toEqual([]);
  });
});

describe("what the size of a drawing means", () => {
  const sheet = sheetOf(drawPlan(VILLA, { ...PLAIN, furniture: true, titleBlock: true }), { meters: 0.01 });

  it("marks a door of the usual width", () => {
    const width = ({ a, b }: Door) => Math.hypot(a[0] - b[0], a[1] - b[1]) * 0.01;
    const known = (door: Door) => VILLA.openings.some((opening) => opening.kind === "door" && Math.abs(opening.width - width(door)) < 0.001);
    expect(known(doorOf(sheet)!)).toBe(true);
    // From the doors that were found, whatever is drawn: the one into the powder room is the nearest to the middle.
    const found = { draft: VILLA, laid: { meters: 0.01, origin: [100, 100] as Point, turn: 0 }, notes: [] };
    expect(known(doorIn(found)!)).toBe(true);
    expect(doorIn({ ...found, draft: { ...VILLA, openings: [] } })).toBeNull();
    expect(doorOf({ ...sheet, arcs: [] })).toBeNull();
    // Nothing of it inside the frame.
    expect(doorOf(sheet, { left: -500, right: -400, top: -500, bottom: -400 })).toBeNull();
  });

  it("tells where the building is on the sheet", () => {
    const box = buildingOn({ draft: VILLA, laid: { meters: 0.01, origin: [100, 100], turn: 0 }, notes: [] })!;
    expect(box).toEqual({ left: 100, top: 100, right: near(2000), bottom: near(1450) });
    expect(buildingOn({ draft: { plan: planOf([]), openings: [] }, laid: { meters: 1, origin: [0, 0], turn: 0 }, notes: [] })).toBeNull();
  });

  it("measures from the ends and crossings of lines", () => {
    const lines = new LineIndex([[[0, 0], [100, 0]], [[50, -20], [50, 30]]], 5);
    expect(onLines([99, 1], lines, 3)).toEqual([100, 0]);
    expect(onLines([51, 1], lines, 3)).toEqual([50, 0]);
    expect(onLines([20, 2], lines, 3)).toEqual([20, 0]);
    expect(onLines([20, 9], lines, 3)).toEqual([20, 9]);
    expect(onLines([20, 9], null, 3)).toEqual([20, 9]);
    // Level with where it was started, and on to the line it reaches.
    expect(onLines([48.5, 21.5], lines, 3, [0, 20])).toEqual([near(50), 20]);
    expect(onLines([30, 21.5], lines, 3, [0, 20])).toEqual([30, 20]);
    expect(onLines([1, 1], lines, 3, [0, 20])).toEqual([0, 0]);
  });
});
