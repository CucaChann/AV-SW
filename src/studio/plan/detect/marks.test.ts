import { describe, expect, it } from "vitest";
import type { Point } from "../types";
import { placeRooms } from "../rooms";
import type { PlanDraft, PlanOpening } from "../types";
import { markOf, withMarks } from "./marks";

const INCH = 0.0254;
const word = (text: string, at: Point) => ({ text, at, width: 0.5, height: 0.12, turn: 0 });

/** A room of 6 by 4 m with another one beside it, and one opening in the wall to the outside or between the two. */
function withOne(kind: PlanOpening["kind"], width: number, between: boolean): PlanDraft {
  const corners = [[0, 0], [6, 0], [6, 4], [0, 4], [10, 0], [10, 4]].map(([x, z], i) => ({ id: `c${i}`, x, z }));
  const walls = [[0, 1], [1, 2], [2, 3], [3, 0], [1, 4], [4, 5], [5, 2]].map(([a, b], i) => ({ id: `w${i}`, from: `c${a}`, to: `c${b}`, thickness: i === 1 ? 0.1 : 0.2 }));
  return { plan: { corners, walls, rooms: [] }, openings: [{ id: "o", wallId: between ? "w1" : "w0", kind, at: 2, width, sill: kind === "window" ? 0.61 : 0, head: 2.134 }] };
}

const marked = (kind: PlanOpening["kind"], width: number, between: boolean, text = "") => {
  const draft = withOne(kind, width * INCH, between);
  const [{ kind: now, sill, head }] = withMarks(draft, placeRooms(draft.plan).rooms, text ? [word(text, between ? [6.4, 2] : [2, -0.4])] : []);
  return [now, ...[sill, head].map((value) => Math.round(value / INCH))];
};

describe("sizes beside openings", () => {
  it("are read the American way", () => {
    const size = (text: string) => { const mark = markOf(text); return mark && [mark.width, mark.height].map((value) => Math.round(value / INCH)); };
    expect(["2668", "6068 S.G.D.", "16070 O.H. DOOR", "5050 XO", "3080"].map(size)).toEqual([[30, 80], [72, 80], [192, 84], [60, 60], [36, 96]]);
    expect(["12'-6\"", "2023-05-01", "104", "1500", "KITCHEN", "2668.5", "99999"].map(size)).toEqual(Array.from({ length: 7 }, () => null));
  });

  it.each<[string, Parameters<typeof marked>, ReturnType<typeof marked>]>([
    ["a window as high as a door is a sliding door", ["window", 72, false, "6068 S.G.D."], ["sliding-door", 0, 80]],
    ["the door of a garage is no glass", ["window", 192, false, "16070 O.H. DOOR"], ["garage-door", 0, 84]],
    ["the door of a garage is as high as it says", ["passage", 108, false, "9080 OVERHEAD"], ["garage-door", 0, 96]],
    ["panels that slide in a low opening are a window", ["sliding-door", 72, false, "6040 XO"], ["window", 36, 84]],
    ["a door is as high as it says", ["door", 36, false, "3080"], ["door", 0, 96]],
    ["a size that doesn't fit belongs to another opening", ["window", 72, false, "2668"], ["window", 24, 84]],
    ["a window stays one without a size", ["window", 72, false], ["window", 24, 84]],
    ["between two rooms it is a passage", ["window", 72, true], ["passage", 0, 84]],
    ["a glass door between two rooms stays one", ["sliding-door", 72, true], ["sliding-door", 0, 84]],
  ])("%s", (_, how, result) => expect(marked(...how)).toEqual(result));
});

describe("the front of a garage", () => {
  const front = (kind: PlanOpening["kind"], width: number, name: string, between = false) => {
    const draft = withOne(kind, width * INCH, between);
    // Its name is in the room with the opening.
    return withMarks(draft, placeRooms(draft.plan).rooms, [word(name, [3, 2])])[0].kind;
  };

  it("is a garage door, with or without lines in it", () => {
    for (const kind of ["window", "passage"] as const) expect(front(kind, 192, "2-CAR GARAGE")).toBe("garage-door");
  });

  it("isn't the glass of a living room that is one space with the garage", () => {
    const draft = withOne("window", 102 * INCH, false);
    const both = (garage: Point, living: Point) => withMarks(draft, placeRooms(draft.plan).rooms, [word("GARAGE", garage), word("LIVING ROOM", living)])[0].kind;
    expect(both([5, 3.5], [2, 1])).toBe("window");
    expect(both([2, 1], [5, 3.5])).toBe("garage-door");
  });

  it("isn't seen in doors for people, between rooms or in other rooms", () => {
    expect(front("window", 36, "GARAGE")).toBe("window");
    expect(front("door", 36, "GARAGE")).toBe("door");
    expect(front("passage", 96, "GARAGE", true)).toBe("passage");
    expect(front("sliding-door", 144, "GREAT ROOM")).toBe("sliding-door");
    expect(front("sliding-door", 144, "GARAGE")).toBe("sliding-door");
    for (const note of ["GARAGE DOOR ABOVE", "WALL BETWEEN GARAGE AND HOUSE"]) expect(front("passage", 96, note)).toBe("passage");
  });
});
