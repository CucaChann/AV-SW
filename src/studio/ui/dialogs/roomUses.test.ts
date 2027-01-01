import { describe, expect, it } from "vitest";
import { KIND_NAMES, ROOM_KINDS, roomKind } from "../../plan/roomKind";
import { chosenRooms, KEEP, saysItself, USES } from "./roomUses";

const room = (id: string, name: string, pieces = 0) => ({ id, name, pieces });

describe("what rooms are for", () => {
  it("has a usual name for each kind that says so", () => {
    for (const kind of ROOM_KINDS) expect(roomKind(KIND_NAMES[kind])).toBe(kind);
    expect(new Set(USES.map(({ label }) => label)).size).toBe(USES.length);
  });

  it("is read from the name, or from what was said before", () => {
    expect(saysItself({ name: "Primary bedroom" })).toBe("Bedroom");
    expect(saysItself({ name: "Living room, kitchen" })).toBe("Kitchen and living room");
    expect(saysItself({ name: "Garage" })).toBe("Garage, stays empty");
    expect(saysItself({ name: "Room 4" })).toBeNull();
    expect(saysItself({ name: "Room 4", use: "office" })).toBe("Study");
  });

  it("leaves out rooms with furniture, without a use, and those to leave empty", () => {
    const rooms = [room("a", "Kitchen"), room("b", "Bedroom", 6), room("c", "Room 3"), room("d", "Garage"), room("e", "Hall")];
    expect(chosenRooms(rooms, { e: KEEP })).toEqual([rooms[0]]);
    expect(chosenRooms(rooms, { b: "", c: "dining", d: "office" })).toEqual([rooms[0], rooms[1], { ...rooms[2], use: "dining" }, { ...rooms[3], use: "office" }, rooms[4]]);
  });

  it("keeps in mind what was said before", () => {
    const before = { ...room("a", "Owner's retreat"), use: "bedroom" as const };
    expect(chosenRooms([before], {})).toEqual([before]);
    expect(chosenRooms([before], { a: "office" })).toEqual([{ ...before, use: "office" }]);
  });
});
