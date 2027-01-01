import { describe, expect, it } from "vitest";
import { furnish } from "../layout/furnish";
import { madeUpHome } from "../layout/furnish/testing/homes";
import { startFromPlan } from "../model/fromPlan";
import { addElement, moveElement, removeSelection, updateElement } from "../model/operations";
import { elementSize } from "../model/placement";
import { updateRoom } from "../model/roomChange";
import { TEMPLATES } from "../model/templates";
import type { Element, StudioDocument } from "../model/types";
import { feet, formatLength } from "../model/units";
import { distanceToSegment } from "../plan/geometry";
import { HOUSES } from "../plan/testing/houses";
import { faceOf } from "../scene/frames";
import { shellOf } from "../scene/shell";
import { theSurface } from "../scene/surfaceNames";
import { checks } from "./checks";
import { catalog, emptyRoom, sceneOf } from "./testRoom";

const template = (id: string) => TEMPLATES.find((item) => item.id === id)!.build(catalog);
/** What the checks say about pieces, and about lamps that lost theirs. */
const told = (document: StudioDocument) =>
  checks(document, sceneOf(document), catalog)
    .filter(({ target, title }) => target?.kind === "element" || title === "Lamp with nothing under it")
    .map(({ severity, title, detail }) => [severity, title, detail]);

const blank = { wall: null, along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params: {}, finishes: {} };
/** The 10 by 5 m test room, 2.7 m high, with one piece in it. */
const withPiece = (piece: Partial<Element> & { kind: string; name: string }) => addElement(emptyRoom(), { ...blank, ...piece }).document;

describe("checks on pieces", () => {
  it("points out millwork that is wider than its wall, and the light measured on it", () => {
    const kitchen = updateRoom(template("kitchen"), { width: feet(14) });
    expect(told(kitchen)).toContainEqual([
      "problem",
      "Wider than its wall",
      "Kitchen wall: 17'-9\" wide, on a wall of 14'-0\". Make it narrower. The linear light on it (L1 to L3) is measured at this width too.",
    ]);
  });

  it("points out a piece past a corner, and not one that ends there", () => {
    const document = template("great-room");
    // The way it was stored before pieces were held to their wall.
    const past = updateElement(document, "shelves-left", { wall: "east" });
    expect(told(past)).toEqual([["problem", "Reaches past the wall", "Bookcase, left: 2'-9\" past the left corner of the east wall. Move it into the room, or make it smaller."]]);
    const [finding] = checks(past, sceneOf(past), catalog);
    expect(finding.target).toEqual({ kind: "element", id: "shelves-left" });
    const { room } = document;
    const width = document.elements.find((item) => item.id === "shelves-left")!.params.width;
    expect(told(updateElement(document, "shelves-left", { along: (width - room.width) / 2 }))).toEqual([]);
  });

  it("has nothing to correct in homes that the program built and furnished itself", () => {
    const homes = [...Object.entries(HOUSES).map(([name, draft]) => startFromPlan(draft, { name, height: 2.7432 })), ...[7, 9, 27, 102].map(madeUpHome)];
    expect(homes.flatMap((home) => told(furnish(home).document))).toEqual([]);
  });

  it("says nothing about a door that was drawn right at a corner, or that is almost as wide as its wall", () => {
    const home = startFromPlan(HOUSES.manor, { name: "Manor", height: 2.7432 });
    expect(told(home)).toEqual([]);
    const door = home.elements.find(({ name }) => name === "Door, Bedroom 1 to Great room")!;
    expect(told(updateElement(home, door.id, { along: door.along + 0.3 }))).toEqual([
      ["problem", "Reaches past the wall", 'Door, Bedroom 1 to Great room: 10 13/16" past the right corner of the east wall of Bedroom 1. Move it into the room, or make it smaller.'],
    ]);
    // The end of a hallway: the casing goes from corner to corner.
    const door3ft = withPiece({ kind: "door", name: "Door", wall: "east", params: { width: 0.9 } });
    expect(told(updateRoom(door3ft, { depth: 1 }))).toEqual([]);
    expect(told(updateRoom(door3ft, { depth: 0.8 })).map(([, title]) => title)).toEqual(["Wider than its wall"]);
  });

  it("goes by what is there when a piece stands out to one side only", () => {
    // The paper holder is on the right of the toilet, and its left side is free.
    const toilet = { kind: "toilet", name: "Toilet", wall: "north" };
    expect(told(withPiece({ ...toilet, along: 0.42 - 5 }))).toEqual([]);
    expect(told(withPiece({ ...toilet, along: 5 - 0.42 }))).toEqual([["problem", "Reaches past the wall", 'Toilet: 1 9/16" past the right corner of the north wall. Move it into the room, or make it smaller.']]);
    // A tub close to the wall with its filler on the side of the room, and turned the other way.
    const tub = { kind: "tub", name: "Bathtub", z: 0.42 - 2.5 };
    expect(told(withPiece({ ...tub, rotation: 180 }))).toEqual([]);
    expect(told(withPiece(tub))).toEqual([["problem", "Reaches past the wall", 'Bathtub: 4 15/16" past the north wall. Move it into the room, or make it smaller.']]);
  });

  it("points out furniture through a wall, going by its real shape when it is turned", () => {
    const sofa = { kind: "model", modelId: "sofa-boucle-modular", name: "Sofa" };
    // 2.6 m wide, so 0.3 m is through the wall. Turned a quarter it is only 0.975 m deep.
    expect(told(withPiece({ ...sofa, x: 4 }))).toEqual([["problem", "Reaches past the wall", "Sofa: 11 13/16\" past the east wall. Move it into the room, or make it smaller."]]);
    expect(told(withPiece({ ...sofa, x: 4, rotation: 90 }))).toEqual([]);
    // The corners of the box around a round table stick out when it is turned, but the table doesn't.
    expect(told(withPiece({ kind: "model", modelId: "dining-table-marble-round", name: "Table", x: 4.3, rotation: 45 }))).toEqual([]);
  });

  it("names the wall that a piece goes through, and none that are farther on", () => {
    const flat = startFromPlan(HOUSES.flat, { name: "Flat", height: 2.7432 });
    // The living room is open to the kitchen, whose own east wall is farther to the west.
    const { a, b, normal } = faceOf(flat.room, "r0/w4");
    const [x, z] = [(a[0] + b[0]) / 2 + normal[0] * 0.3, (a[1] + b[1]) / 2 + normal[1] * 0.3];
    const table = { ...blank, kind: "table", name: "Table", params: { width: 1, depth: 1 }, x, z };
    expect(told(addElement({ ...flat, elements: [] }, table).document)).toEqual([
      ["problem", "Reaches past the wall", 'Table: 7 7/8" past the east wall 1 of Living room. Move it into the room, or make it smaller.'],
    ]);
  });

  it("goes by what is built on each side, not by the same room all around", () => {
    // Its rim is 2 cm from the wall, with the filler in the room, and then the other way around.
    const tub = { kind: "tub", name: "Tub", z: -2.08, params: { depth: 0.8 } };
    expect(told(withPiece({ ...tub, rotation: 180 }))).toEqual([]);
    expect(told(withPiece(tub))).toEqual([["problem", "Reaches past the wall", "Tub: 5 3/16\" past the north wall. Move it into the room, or make it smaller."]]);
    // The paper hangs to the right of a toilet.
    const toilet = { kind: "toilet", name: "Toilet", wall: "north" };
    expect(told(withPiece({ ...toilet, along: -4.75 }))).toEqual([]);
    expect(told(withPiece({ ...toilet, along: 4.75 })).map(([, , detail]) => detail)).toEqual(["Toilet: 8 1/4\" past the right corner of the north wall. Move it into the room, or make it smaller."]);
  });

  it("has nothing against a door or a window right in a corner, whose casing is cut to fit", () => {
    for (const kind of ["door", "window", "passage", "garage-door"]) {
      const opening = { kind, name: "Opening", wall: "east", params: { width: 2.4 } };
      expect(told(withPiece({ ...opening, along: 1.3 })), kind).toEqual([]);
      expect(told(withPiece({ ...opening, along: 1.4 })).map(([, , detail]) => detail), kind).toEqual(["Opening: 3 15/16\" past the right corner of the east wall. Move it into the room, or make it smaller."]);
    }
    const narrow = { kind: "door", name: "Door", wall: "east", params: { width: 1.8 } };
    const document = withPiece(narrow);
    expect(told({ ...document, room: { ...document.room, depth: 1.82 } })).toEqual([]);
  });

  it("names the wall a piece goes through, and no other that faces the same way", () => {
    const blankHome = { ...startFromPlan(HOUSES.villa, { name: "Home", height: 2.9 }), elements: [], fixtures: [], runs: [] };
    const { spaces } = shellOf(blankHome.room);
    const faces = spaces.flatMap((space) => space.faces).filter(({ length }) => length > 2);
    expect(faces.length).toBeGreaterThan(20);
    const table = { kind: "model", modelId: "dining-table-marble-round", name: "Table" };
    const radius = elementSize({ ...blank, ...table, id: "table" }, blankHome.room).width / 2;
    for (const { id, a, b, normal } of faces) {
      // Its middle is as far from this wall as half its radius, and far enough from the others.
      const [x, z] = [(a[0] + b[0]) / 2 + (normal[0] * radius) / 2, (a[1] + b[1]) / 2 + (normal[1] * radius) / 2];
      if (spaces.flatMap((space) => space.faces).some((other) => other.id !== id && distanceToSegment(other.a, other.b, [x, z]) < radius + 0.02)) continue;
      const details = told(addElement(blankHome, { ...blank, ...table, x, z }).document).map(([, , detail]) => detail);
      expect(details, id).toEqual([`Table: ${formatLength(radius / 2, "imperial")} past ${theSurface(blankHome.room, id)}. Move it into the room, or make it smaller.`]);
    }
  });

  it("points out what is higher than the ceiling, except a stair", () => {
    const low = updateRoom(template("great-room"), { height: feet(7.5), ceiling: { type: "flat" } });
    expect(told(low).filter(([, title]) => title === "Higher than the ceiling").map(([, , detail]) => detail)).toEqual([
      "Bookcase, left: its top is at 8'-6\", and the ceiling at 7'-6\". Make it lower.",
      "Bookcase, right: its top is at 8'-6\", and the ceiling at 7'-6\". Make it lower.",
      "Window: its top is at 8'-7\", and the ceiling at 7'-6\". Make it lower.",
      "Door: its top is at 8'-3 1/8\", and the ceiling at 7'-6\". Make it lower.",
    ]);
    // The stair goes up through it, to the next floor.
    expect(told(updateRoom(template("stair"), { height: feet(8) })).map(([, , detail]) => detail)).toEqual([
      "Front door: its top is at 8'-9 1/8\", and the ceiling at 8'-0\". Make it lower.",
    ]);
  });

  it("points out a lamp whose table is gone, and not one that moved with it", () => {
    const document = template("great-room");
    const table = document.elements.find((item) => item.name === "Side table")!;
    expect(told(moveElement(document, table.id, { x: 0, z: 2 }))).toEqual([]);
    const lamp = document.fixtures.find((item) => item.mount === "floor" && item.position[1] > 0.1)!;
    // Taken out here, the table takes its lamp along. A room from before that can have one in the air.
    expect(told(removeSelection(document, { kind: "element", id: table.id }))).toEqual([]);
    expect(told({ ...document, elements: document.elements.filter((item) => item !== table) })).toEqual([
      ["check", "Lamp with nothing under it", `${lamp.tag}: 1'-9 3/4" above the floor, and not on a piece. Move it onto a piece or down to the floor.`],
    ]);
  });

  it("says nothing about pieces this version doesn't have", () => {
    const document = template("bedroom");
    const headboard = document.elements.findIndex((item) => item.id === "headboard");
    const elements = document.elements.map((item, index) => (index === headboard ? { ...item, kind: "from-a-newer-version", along: 9 } : item));
    expect(told({ ...document, elements })).toEqual([]);
  });
});
