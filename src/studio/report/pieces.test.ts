import { describe, expect, it } from "vitest";
import { addElement, moveElement, removeSelection, updateElement } from "../model/operations";
import { updateRoom } from "../model/roomChange";
import { TEMPLATES } from "../model/templates";
import type { Element, StudioDocument } from "../model/types";
import { feet } from "../model/units";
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

  it("points out furniture through a wall, going by its real shape when it is turned", () => {
    const sofa = { kind: "model", modelId: "sofa-boucle-modular", name: "Sofa" };
    // 2.6 m wide, so 0.3 m is through the wall. Turned a quarter it is only 0.975 m deep.
    expect(told(withPiece({ ...sofa, x: 4 }))).toEqual([["problem", "Reaches past the wall", "Sofa: 11 13/16\" past the east wall. Move it into the room, or make it smaller."]]);
    expect(told(withPiece({ ...sofa, x: 4, rotation: 90 }))).toEqual([]);
    // The corners of the box around a round table stick out when it is turned, but the table doesn't.
    expect(told(withPiece({ kind: "model", modelId: "dining-table-marble-round", name: "Table", x: 4.3, rotation: 45 }))).toEqual([]);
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
    expect(told(removeSelection(document, { kind: "element", id: table.id }))).toEqual([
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
