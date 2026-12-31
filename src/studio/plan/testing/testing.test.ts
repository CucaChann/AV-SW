import { describe, expect, it } from "vitest";
import { distance } from "../geometry";
import { placeRooms } from "../rooms";
import { drawPlan, PLAIN, sheetOf } from "./draw";
import { BAY, FLAT, HOUSES } from "./houses";
import { scorePlan } from "./score";

const inked = (lines: Array<{ a: [number, number]; b: [number, number]; layer?: unknown }>) => lines.reduce((sum, { a, b }) => sum + distance(a, b), 0);

describe("the made-up homes", () => {
  it("have the rooms they were given and no others", () => {
    expect(Object.values(HOUSES).map(({ plan }) => plan.rooms.map(({ name }) => name))).toEqual([
      ["Living room", "Kitchen", "Hall", "Bedroom 1", "Bath", "Bedroom 2"],
      ["Great room", "Kitchen", "Pantry", "Powder", "Closet", "Primary bath", "Primary bedroom", "Hall", "Study", "Bedroom 2", "Bath 2", "Laundry"],
      ["Bedroom", "Kitchen", "Living room"],
      ["Bedroom 1", "Closet", "Closet 2", "Bedroom 2", "Bath", "Great room", "Foyer", "Kitchen", "Pantry", "Garage"],
      ["Primary bedroom", "Living room", "Room 1"],
    ]);
    // 5.84 by 3.74 m between the walls, and 5 cm more where the kitchen is open to it.
    expect(placeRooms(FLAT.plan).rooms[0].area.size).toBeCloseTo(5.84 * 3.74 + 3.24 * 0.05, 6);
  });

  it("get the same score as themselves, and less with a wall or a door gone", () => {
    for (const home of Object.values(HOUSES)) expect(scorePlan(home, home)).toMatchObject({ walls: { found: 1, right: 1 }, rooms: { found: 1, right: 1 }, openings: { found: 1, right: 1 }, missed: [], extra: [] });
    const less = { plan: { ...FLAT.plan, walls: FLAT.plan.walls.slice(0, -1) }, openings: FLAT.openings.slice(1) };
    const score = scorePlan(less, FLAT);
    expect(score.walls.found).toBeLessThan(1);
    expect(score.walls.right).toBe(1);
    expect(score.missed).toEqual(["wall 8.20 5.10 8.20 8.40 (0 %)", "room Bath (6.6 m²)", "room Bedroom 2 (7.7 m²)", "door 0.95 at 4.70 8.40"]);
  });
});

describe("the draughtsman", () => {
  it("draws both faces of every wall and leaves the openings free", () => {
    const strokes = drawPlan(FLAT, { ...PLAIN, windows: "gap", doors: "gap" });
    const closed = drawPlan({ ...FLAT, openings: [] }, PLAIN);
    // Each opening takes its width out of both faces and adds two ends as long as the wall is thick.
    const thickness = (wallId: string) => FLAT.plan.walls.find(({ id }) => id === wallId)!.thickness;
    const change = FLAT.openings.reduce((sum, { width, wallId }) => sum - 2 * width + 2 * thickness(wallId), 0);
    expect(inked(strokes.lines)).toBeCloseTo(inked(closed.lines) + change, 6);
  });

  it("puts a drawing on a sheet in any size and direction", () => {
    const strokes = drawPlan(BAY, PLAIN);
    const sheet = sheetOf(strokes, { meters: 0.001, turn: 30 });
    expect(inked(sheet.lines)).toBeCloseTo(inked(strokes.lines) * 1000, 3);
    expect(sheet.unit?.meters).toBe(0.001);
    expect(sheet.arcs.every(({ from, to }) => to > from)).toBe(true);
  });
});
