import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { roomOf } from "../scene/roomOf";
import { emptyRooms, isFurniture } from "./emptyRooms";
import { isOpening } from "./fromPlan";
import { addElement, addFixtures } from "./operations";
import { TEMPLATES } from "./templates";
import type { Element } from "./types";

const catalog = studioCatalog();
const great = TEMPLATES.find(({ id }) => id === "great-room")!.build(catalog);
const here = new Set([""]);

describe("taking the furniture out of a room", () => {
  it("takes the lights along that are built into it or stand on it, and leaves the building with its systems", () => {
    const left = emptyRooms(great, here);
    expect(left.elements.some(isFurniture)).toBe(false);
    expect(left.elements.filter(isOpening)).toEqual(great.elements.filter(isOpening));
    const devices = (elements: Element[]) => elements.filter((element) => !isFurniture(element) && !isOpening(element));
    expect(devices(great.elements).length).toBeGreaterThan(0);
    expect(devices(left.elements)).toEqual(devices(great.elements));

    const inFurniture = great.runs.filter(({ slotId }) => slotId !== null && !slotId.startsWith("room/"));
    expect(inFurniture.length).toBeGreaterThan(0);
    expect(left.runs).toEqual(great.runs.filter((run) => !inFurniture.includes(run)));
    const onCeiling = great.fixtures.filter(({ mount }) => mount === "ceiling");
    for (const light of onCeiling) expect(left.fixtures).toContain(light);
    expect(left.zones).toBe(great.zones);
  });

  it("takes a lamp with the table it stands on", () => {
    const table: Omit<Element, "id"> = { kind: "plinth", name: "Plinth", wall: null, along: 0, x: 0, z: 0, elevation: 0, rotation: 0, params: { width: 0.5, depth: 0.5, height: 0.6 }, finishes: {} };
    const empty = TEMPLATES.find(({ id }) => id === "empty")!.build(catalog);
    const { document } = addElement(empty, table);
    const { product } = great.fixtures[0];
    const lamp = (x: number, y: number) => ({ product, mount: "floor" as const, position: [x, y, 0] as [number, number, number], normal: [0, 1, 0] as [number, number, number] });
    const lit = addFixtures(document, [lamp(0, 0.6), lamp(1.5, 0)]).document;
    const left = emptyRooms(lit, here);
    expect(left.fixtures.map(({ position }) => position)).toEqual([[1.5, 0, 0]]);
  });

  it("changes nothing where there is no furniture, and only the rooms asked for", () => {
    expect(emptyRooms(great, new Set(["another"]))).toBe(great);
    const bare = emptyRooms(great, here);
    expect(emptyRooms(bare, here)).toBe(bare);
    expect(great.elements.every((element) => roomOf(great.room, element).id === "")).toBe(true);
  });
});
